import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../firebase/firebase';
import { doc, collection, onSnapshot, setDoc, getDoc } from 'firebase/firestore';
import { formatDayDate, getWeekRangeStr, getDefaultSunday } from '../utils/dateUtils';
import { createEmptyScheduleFromKitchen } from '../utils/scheduleUtils';
import { CalendarDays, CheckCircle2, AlertCircle, RefreshCw, UserPlus, RotateCcw, Edit3, Lock, ShieldCheck, AlertTriangle, Smartphone } from 'lucide-react';

const DEVICE_ID_KEY = 'toraniot_device_id_v1';
const CACHE_KEY = 'toraniot_verified_soldier_v2';

const normalizeName = (str) => String(str || '').trim().replace(/\s+/g, ' ');
const makeSoldierKey = (name, dept) => `${normalizeName(name)}_${normalizeName(dept)}`;
const makeLockDocId = (soldierKey) => soldierKey.replace(/\//g, '_');

const getOrCreateDeviceId = () => {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return `dev_fallback_${Date.now()}`;
  }
};

const SoldierWeeklyScreen = () => {
  const [deviceId] = useState(() => getOrCreateDeviceId());
  const [justiceData, setJusticeData] = useState(null);
  const [departmentsData, setDepartmentsData] = useState([]);
  const [historyStats, setHistoryStats] = useState(null);
  const [kitchenData, setKitchenData] = useState(null);
  const [deviceLocks, setDeviceLocks] = useState({}); // { [soldierKey]: { id, soldierKey, name, department, deviceId, lockedAt } }

  const [loadingJustice, setLoadingJustice] = useState(true);
  const [loadingRoster, setLoadingRoster] = useState(true);
  const [loadingLocks, setLoadingLocks] = useState(true);

  // Soldier identity gate state
  const [verifiedSoldier, setVerifiedSoldier] = useState(null);
  const [selectedDept, setSelectedDept] = useState('');
  const [selectedSoldierKey, setSelectedSoldierKey] = useState('');
  const [authError, setAuthError] = useState('');
  const [isClaimingLock, setIsClaimingLock] = useState(false);

  // Modal for slot self-assignment / self-removal
  const [activeSlotModal, setActiveSlotModal] = useState(null);

  // Toast messages
  const [toast, setToast] = useState(null); // { type: 'success' | 'error' | 'warning', text: string }

  const showToast = (text, type = 'success') => {
    setToast({ text, type });
    setTimeout(() => {
      setToast(prev => (prev && prev.text === text ? null : prev));
    }, 4500);
  };

  useEffect(() => {
    // 1. האזנה בזמן אמת לטבלת השבצ״ק השבועית
    const unsubJustice = onSnapshot(doc(db, 'justiceTable', 'current'), (docSnap) => {
      if (docSnap.exists() && docSnap.data().schedule) {
        setJusticeData(docSnap.data());
      } else {
        setJusticeData(null);
      }
      setLoadingJustice(false);
    });

    // 2. האזנה לרשימת המחלקות והחיילים הפעילים + טבלת הצדק
    let depsLoaded = false;
    let statsLoaded = false;
    const checkRosterLoaded = () => {
      if (depsLoaded && statsLoaded) setLoadingRoster(false);
    };

    const unsubDepartments = onSnapshot(collection(db, 'activeDepartments'), (snapshot) => {
      const deps = [];
      snapshot.forEach(docSnap => deps.push(docSnap.data()));
      setDepartmentsData(deps);
      depsLoaded = true;
      checkRosterLoaded();
    });

    const unsubHistory = onSnapshot(doc(db, 'history', 'stats'), (docSnap) => {
      setHistoryStats(docSnap.exists() ? docSnap.data() : {});
      statsLoaded = true;
      checkRosterLoaded();
    });

    // 3. האזנה לדרישות המטבח העדכניות לאכיפת מכסת תורנים מקסימלית
    const unsubKitchen = onSnapshot(doc(db, 'activeWeek', 'kitchen'), (docSnap) => {
      if (docSnap.exists()) {
        setKitchenData(docSnap.data());
      } else {
        setKitchenData(null);
      }
    });

    // 4. האזנה בזמן אמת לנעילות הטלפונים (soldierDevices)
    const unsubLocks = onSnapshot(collection(db, 'soldierDevices'), (snapshot) => {
      const map = {};
      snapshot.forEach(d => {
        const data = d.data();
        const key = data.soldierKey || d.id;
        map[key] = { id: d.id, ...data };
      });
      setDeviceLocks(map);
      setLoadingLocks(false);
    });

    return () => {
      unsubJustice();
      unsubDepartments();
      unsubHistory();
      unsubKitchen();
      unsubLocks();
    };
  }, []);

  // הצלבת חיילים פעילים מול טבלת הצדק לפי מפתח ייחודי (שם + מחלקה) כדי למנוע התנגשות שמות זהים כמו "בן (טנ״א)" ו"בן (תקשוב)"
  const verifiedRosterList = useMemo(() => {
    const statsKeySet = new Set();
    Object.keys(historyStats || {}).forEach((rawKey) => {
      const parts = rawKey.split('_');
      const sName = normalizeName(parts[0]);
      const sDept = normalizeName(parts.slice(1).join('_'));
      if (sName && sDept) {
        statsKeySet.add(makeSoldierKey(sName, sDept));
      }
    });

    const list = [];
    const seen = new Set();

    (departmentsData || []).forEach((dep) => {
      const depName = normalizeName(dep.departmentName);
      if (!depName) return;
      (dep.soldiers || []).forEach((s) => {
        const sName = normalizeName(s.name);
        if (!sName) return;
        const key = makeSoldierKey(sName, depName);
        if (seen.has(key)) return;
        // חייל מן המניין = מופיע במחלקה הפעילה ובטבלת הצדק (או במחלקה הפעילה אם טבלת הצדק ריקה)
        if (statsKeySet.size === 0 || statsKeySet.has(key)) {
          seen.add(key);
          list.push({ key, name: sName, department: depName });
        }
      });
    });

    list.sort((a, b) => a.department.localeCompare(b.department, 'he') || a.name.localeCompare(b.name, 'he'));
    return list;
  }, [departmentsData, historyStats]);

  const verifiedRosterMap = useMemo(() => {
    const m = new Map();
    verifiedRosterList.forEach(item => m.set(item.key, item));
    return m;
  }, [verifiedRosterList]);

  const availableDepartments = useMemo(() => {
    const set = new Set(verifiedRosterList.map(s => s.department));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'he'));
  }, [verifiedRosterList]);

  const soldiersInSelectedDept = useMemo(() => {
    if (!selectedDept) return [];
    return verifiedRosterList.filter(s => s.department === selectedDept);
  }, [verifiedRosterList, selectedDept]);

  // סנכרון אוטומטי ונעילת טלפון בזמן אמת מול Firestore (soldierDevices)
  // אם הטלפון הזה נעול ב-Firestore על משתמש מסוים - הוא נשאר נעול עליו.
  // אם המנהל איפס את הנעילה מרחוק - הטלפון מתנתק אוטומטית וחוזר למסך הזיהוי.
  useEffect(() => {
    if (loadingRoster || loadingLocks) return;

    const myActiveLock = Object.values(deviceLocks).find(lock => lock.deviceId === deviceId);

    if (myActiveLock) {
      const rosterMatch = verifiedRosterMap.get(myActiveLock.soldierKey);
      if (rosterMatch) {
        setVerifiedSoldier(rosterMatch);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(rosterMatch));
        } catch {
          // ignore storage quota errors
        }
        return;
      }
    }

    // אין נעילה פעילה למכשיר זה ב-Firestore (או שהמנהל איפס מרחוק) -> מנקה cache ומחזיר למסך זיהוי
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch {
      // ignore
    }
    setVerifiedSoldier(null);
  }, [loadingRoster, loadingLocks, deviceLocks, deviceId, verifiedRosterMap]);

  // חישוב מכסת התורנים המקסימלית לכל יום ומשמרת לפי הגדרות המטבח
  const maxSlotsByDay = useMemo(() => {
    if (!kitchenData) return null;
    const startDate = justiceData?.startDate || getDefaultSunday();
    const overrides = kitchenData?.kitchenOverrides || {};
    const template = createEmptyScheduleFromKitchen(kitchenData, overrides, startDate);
    return template.map(d => ({
      morning: (d.morning || []).length,
      evening: (d.evening || []).length
    }));
  }, [kitchenData, justiceData?.startDate]);

  const getMaxAllowedSlots = (dayIdx, shiftTime) => {
    const currentLen = (justiceData?.schedule?.[dayIdx]?.[shiftTime] || []).length;
    if (maxSlotsByDay && maxSlotsByDay[dayIdx]) {
      return maxSlotsByDay[dayIdx][shiftTime];
    }
    return currentLen;
  };

  // הזדהות ונעילת טלפון על משתמש יחיד
  const handleClaimAndLockIdentity = async (e) => {
    e.preventDefault();
    if (!selectedDept) {
      setAuthError('אנא בחר את המחלקה שלך.');
      return;
    }
    if (!selectedSoldierKey) {
      setAuthError('אנא בחר את שמך מהרשימה.');
      return;
    }

    const match = verifiedRosterMap.get(selectedSoldierKey);
    if (!match) {
      setAuthError('החייל שנבחר אינו מופיע בטבלת הצדק כחייל מן המניין.');
      return;
    }

    setIsClaimingLock(true);
    setAuthError('');

    try {
      // בדיקה האם המכשיר הזה כבר נעול על משתמש אחר
      const existingMyLock = Object.values(deviceLocks).find(lock => lock.deviceId === deviceId);
      if (existingMyLock && existingMyLock.soldierKey !== match.key) {
        setAuthError(`מכשיר זה כבר נעול על המשתמש "${existingMyLock.name} (${existingMyLock.department})". רק המנהל יכול לאפס את הנעילה מרחוק.`);
        return;
      }

      // בדיקה ישירה ב-Firestore האם המשתמש כבר נעול על טלפון אחר
      const lockDocId = makeLockDocId(match.key);
      const lockRef = doc(db, 'soldierDevices', lockDocId);
      const lockSnap = await getDoc(lockRef);

      if (lockSnap.exists()) {
        const lockData = lockSnap.data();
        if (lockData.deviceId && lockData.deviceId !== deviceId) {
          setAuthError(`המשתמש "${match.name} (${match.department})" כבר נעול על טלפון אחר. אם החלפת טלפון, בקש ממנהל התורנויות לאפס את הנעילה מרחוק.`);
          return;
        }
      }

      // נעילת המשתמש על הטלפון הזה ב-Firestore + cache
      await setDoc(lockRef, {
        soldierKey: match.key,
        name: match.name,
        department: match.department,
        deviceId,
        lockedAt: new Date().toISOString()
      });

      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(match));
      } catch {
        // ignore
      }
      setVerifiedSoldier(match);
    } catch (err) {
      console.error('Error locking soldier device:', err);
      setAuthError('אירעה שגיאה באימות המשתמש. נסה שוב.');
    } finally {
      setIsClaimingLock(false);
    }
  };

  const isSlotOwnedByMe = (slot) => {
    if (!slot || !verifiedSoldier) return false;
    return (
      normalizeName(slot.name) === verifiedSoldier.name &&
      normalizeName(slot.department) === verifiedSoldier.department
    );
  };

  // בדיקה האם לחיצה על משבצת מותרת לחייל המחובר
  const handleSlotClick = (dayIdx, shiftTime, slotIdx, soldier, dayShortName, dayDateStr) => {
    if (!verifiedSoldier) return;

    if (justiceData?.isSigned) {
      showToast('השבצ״ק כבר נחתם והועבר לטבלת הצדק — לא ניתן לבצע שינויים.', 'warning');
      return;
    }

    const isEmpty = !soldier?.name || soldier?.isSlotEmpty;
    const maxAllowed = getMaxAllowedSlots(dayIdx, shiftTime);

    if (isEmpty) {
      const targetShift = justiceData?.schedule?.[dayIdx]?.[shiftTime] || [];
      const filledCount = targetShift.filter(s => s && s.name && !s.isSlotEmpty).length;
      if (slotIdx >= maxAllowed || filledCount >= maxAllowed) {
        showToast('אסור לחרוג ממכסת התורנים שהוגדרה למשמרת זו!', 'error');
        return;
      }

      const alreadyInShift = targetShift.some(s => s && !s.isSlotEmpty && isSlotOwnedByMe(s));
      if (alreadyInShift) {
        showToast('כבר שובצת במשמרת זו! לא ניתן לשבץ את עצמך פעמיים באותה משמרת.', 'warning');
        return;
      }

      setActiveSlotModal({
        mode: 'assign_self',
        dayIdx,
        shiftTime,
        slotIdx,
        soldier,
        dayShortName,
        dayDateStr
      });
      return;
    }

    // משבצת תפוסה: מותר לערוך רק אם זה השם+מחלקה של החייל המחובר!
    if (!isSlotOwnedByMe(soldier)) {
      showToast(`אסור לערוך או לשנות משמרת של חייל אחר (${soldier.name} - ${soldier.department})! ניתן לערוך רק משבצות פנויות או את המשמרות שלך.`, 'error');
      return;
    }

    setActiveSlotModal({
      mode: 'edit_own',
      dayIdx,
      shiftTime,
      slotIdx,
      soldier,
      dayShortName,
      dayDateStr
    });
  };

  // שיבוץ עצמי של החייל המחובר למשבצת פנויה
  const handleAssignSelfToSlot = async () => {
    if (!activeSlotModal || !justiceData?.schedule || !verifiedSoldier) return;
    if (justiceData.isSigned) {
      showToast('השבצ״ק כבר נחתם — לא ניתן לערוך.', 'error');
      setActiveSlotModal(null);
      return;
    }

    const { dayIdx, shiftTime, slotIdx } = activeSlotModal;
    const newSchedule = [...justiceData.schedule];
    const targetShift = [...(newSchedule[dayIdx][shiftTime] || [])];
    const currentSlot = targetShift[slotIdx];

    // אכיפה קשיחה: המשבצת חייבת להיות פנויה
    if (currentSlot && currentSlot.name && !currentSlot.isSlotEmpty) {
      showToast('משבצת זו כבר תפוסה ע״י חייל אחר — לא ניתן לדרוס אותה!', 'error');
      setActiveSlotModal(null);
      return;
    }

    // אכיפה קשיחה: לא לחרוג ממכסת התורנים המוגדרת למשמרת
    const maxAllowed = getMaxAllowedSlots(dayIdx, shiftTime);
    const filledCount = targetShift.filter(s => s && s.name && !s.isSlotEmpty).length;
    if (slotIdx >= maxAllowed || filledCount >= maxAllowed) {
      showToast('אסור לשבץ יותר תורנים מהמכסה שהוגדרה למשמרת זו!', 'error');
      setActiveSlotModal(null);
      return;
    }

    // אכיפה קשיחה: לא לשבץ את אותו חייל פעמיים באותה משמרת
    const alreadyInShift = targetShift.some(s => s && !s.isSlotEmpty && isSlotOwnedByMe(s));
    if (alreadyInShift) {
      showToast('כבר שובצת במשמרת זו!', 'warning');
      setActiveSlotModal(null);
      return;
    }

    const existingOrigName = normalizeName(currentSlot?.originalName || '');
    const existingOrigDept = normalizeName(currentSlot?.originalDepartment || '');
    const differsFromOriginal =
      verifiedSoldier.name !== existingOrigName ||
      (existingOrigDept && verifiedSoldier.department !== existingOrigDept);

    targetShift[slotIdx] = {
      name: verifiedSoldier.name,
      department: verifiedSoldier.department,
      isAgam: verifiedSoldier.department === 'אג"ם',
      originalName: existingOrigName,
      originalDepartment: existingOrigDept,
      isEdited: differsFromOriginal,
      editedBySoldier: differsFromOriginal,
      editedByName: differsFromOriginal ? `${verifiedSoldier.name} (${verifiedSoldier.department})` : '',
      isSlotEmpty: false
    };

    newSchedule[dayIdx][shiftTime] = targetShift;

    await setDoc(doc(db, 'justiceTable', 'current'), {
      ...justiceData,
      schedule: newSchedule
    });

    setActiveSlotModal(null);
    if (differsFromOriginal) {
      showToast('שובצת למשמרת (מסומן בכתום כיוון ששונה מהשבצ״ק המקורי).', 'warning');
    } else {
      showToast('שובצת בהצלחה למשמרת!', 'success');
    }
  };

  // הסרה עצמית ממשבצת ששייכת לחייל המחובר בלבד
  const handleClearOwnSlot = async () => {
    if (!activeSlotModal || !justiceData?.schedule || !verifiedSoldier) return;
    if (justiceData.isSigned) {
      showToast('השבצ״ק כבר נחתם — לא ניתן לערוך.', 'error');
      setActiveSlotModal(null);
      return;
    }

    const { dayIdx, shiftTime, slotIdx } = activeSlotModal;
    const newSchedule = [...justiceData.schedule];
    const targetShift = [...(newSchedule[dayIdx][shiftTime] || [])];
    const currentSlot = targetShift[slotIdx];

    // אכיפה קשיחה: מותר להסיר רק משבצת ששייכת לחייל המחובר
    if (!isSlotOwnedByMe(currentSlot)) {
      showToast('אסור למחוק או לרוקן משמרת של חייל אחר!', 'error');
      setActiveSlotModal(null);
      return;
    }

    const existingOrigName = normalizeName(currentSlot?.originalName || '');
    const existingOrigDept = normalizeName(currentSlot?.originalDepartment || '');
    const wasOriginallyAssigned = Boolean(existingOrigName);

    targetShift[slotIdx] = {
      name: '',
      department: '',
      isSlotEmpty: true,
      originalName: existingOrigName,
      originalDepartment: existingOrigDept,
      isEdited: wasOriginallyAssigned,
      editedBySoldier: wasOriginallyAssigned,
      editedByName: wasOriginallyAssigned ? `${verifiedSoldier.name} (${verifiedSoldier.department})` : ''
    };

    newSchedule[dayIdx][shiftTime] = targetShift;

    await setDoc(doc(db, 'justiceTable', 'current'), {
      ...justiceData,
      schedule: newSchedule
    });

    setActiveSlotModal(null);
    showToast(
      wasOriginallyAssigned
        ? 'הסרת את עצמך ממשמרת שהוגדרה בשבצ״ק המקורי (מסומן בכתום לבקרת מנהל).'
        : 'המשבצת רוקנה וחזרה למצב פנוי.',
      wasOriginallyAssigned ? 'warning' : 'success'
    );
  };

  if (loadingJustice || loadingRoster || loadingLocks) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '80vh', color: 'var(--text-secondary)' }}>
        <RefreshCw size={36} className="animate-spin" style={{ marginBottom: '1rem', color: 'var(--primary-color)' }} />
        <p>טוען את לוח התורנויות וטבלת הצדק...</p>
      </div>
    );
  }

  // מסך הזדהות ונעילת טלפון (חד-פעמי עד איפוס מרחוק ע״י המנהל)
  if (!verifiedSoldier) {
    return (
      <div className="animate-fade-in" style={{ maxWidth: '480px', margin: '3rem auto', padding: '1rem', direction: 'rtl' }}>
        <div className="glass-panel" style={{ padding: '2rem', borderColor: 'rgba(99, 102, 241, 0.5)', textAlign: 'center' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '58px', height: '58px', borderRadius: '50%', backgroundColor: 'rgba(99, 102, 241, 0.18)', border: '1px solid rgba(99, 102, 241, 0.45)', marginBottom: '1rem' }}>
            <ShieldCheck size={30} color="var(--primary-color)" />
          </div>
          <h2 style={{ margin: '0 0 0.5rem 0', fontSize: '1.5rem' }}>זיהוי חייל ונעילת מכשיר</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', margin: '0 0 1.35rem 0', lineHeight: 1.5 }}>
            בחר את המחלקה ואת שמך מתוך רשימת החיילים בטבלת הצדק.
            <br />
            <strong style={{ color: '#fbbf24' }}>שים לב:</strong> לאחר האישור, המשתמש שלך יינעל על הטלפון הזה בלבד ורק מנהל התורנויות יוכל לאפס את הנעילה מרחוק.
          </p>

          <form onSubmit={handleClaimAndLockIdentity} style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem', textAlign: 'right' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.88rem', color: 'var(--text-secondary)', marginBottom: '0.35rem', fontWeight: 600 }}>
                1. בחר מחלקה:
              </label>
              <select
                value={selectedDept}
                onChange={(e) => {
                  setSelectedDept(e.target.value);
                  setSelectedSoldierKey('');
                  if (authError) setAuthError('');
                }}
                className="input-field"
                style={{ width: '100%', padding: '0.7rem 0.85rem', backgroundColor: '#0f172a', color: 'white', borderRadius: '8px', fontSize: '0.98rem' }}
              >
                <option value="">-- בחר מחלקה --</option>
                {availableDepartments.map(dep => (
                  <option key={dep} value={dep}>{dep}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.88rem', color: 'var(--text-secondary)', marginBottom: '0.35rem', fontWeight: 600 }}>
                2. בחר את שמך (חייל מן המניין בטבלת הצדק):
              </label>
              <select
                value={selectedSoldierKey}
                disabled={!selectedDept}
                onChange={(e) => {
                  setSelectedSoldierKey(e.target.value);
                  if (authError) setAuthError('');
                }}
                className="input-field"
                style={{
                  width: '100%',
                  padding: '0.7rem 0.85rem',
                  backgroundColor: '#0f172a',
                  color: 'white',
                  borderRadius: '8px',
                  fontSize: '0.98rem',
                  opacity: selectedDept ? 1 : 0.55
                }}
              >
                <option value="">{selectedDept ? '-- בחר את שמך --' : '-- בחר קודם מחלקה --'}</option>
                {soldiersInSelectedDept.map(s => {
                  const lock = deviceLocks[s.key];
                  const lockedByOther = Boolean(lock && lock.deviceId !== deviceId);
                  return (
                    <option key={s.key} value={s.key} disabled={lockedByOther}>
                      {s.name} ({s.department}){lockedByOther ? ' 🔒 נעול על טלפון אחר' : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            {authError && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.45)', color: '#fca5a5', padding: '0.7rem 0.85rem', borderRadius: '8px', fontSize: '0.86rem', lineHeight: 1.4 }}>
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isClaimingLock}
              className="btn"
              style={{ width: '100%', padding: '0.75rem', fontSize: '1rem', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
            >
              <Lock size={17} /> {isClaimingLock ? 'מאמת ונועל מכשיר...' : 'אמת שם ונעל על טלפון זה'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const weekDisplay = justiceData?.weekTitle
    ? justiceData.weekTitle
    : (justiceData?.startDate ? `שבוע ${getWeekRangeStr(justiceData.startDate)}` : 'שבוע נוכחי');

  const renderShiftColumn = (day, dayIdx, shiftTime, dayDateStr) => {
    const rawSlots = day[shiftTime] || [];
    const maxAllowed = getMaxAllowedSlots(dayIdx, shiftTime);
    const visibleSlots = rawSlots.slice(0, Math.max(maxAllowed, rawSlots.filter(s => s && s.name && !s.isSlotEmpty).length));

    if (visibleSlots.length === 0) {
      return (
        <div style={{ padding: '0.6rem 0.5rem', textAlign: 'center' }}>
          <span style={{ opacity: 0.35, fontSize: '0.9rem' }}>-</span>
        </div>
      );
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
        {visibleSlots.map((s, idx) => {
          const isEmpty = !s?.name || s?.isSlotEmpty;
          const isOverCap = idx >= maxAllowed;

          if (isEmpty) {
            if (isOverCap) return null;
            const wasRemovedFromOriginal = Boolean(s?.editedBySoldier && s?.originalName);

            return (
              <div
                key={idx}
                onClick={() => handleSlotClick(dayIdx, shiftTime, idx, s, day.shortName, dayDateStr)}
                style={{
                  padding: '0.55rem 0.5rem',
                  borderRadius: '6px',
                  border: wasRemovedFromOriginal
                    ? '1.5px dashed rgba(249, 115, 22, 0.7)'
                    : '1.5px dashed rgba(99, 102, 241, 0.45)',
                  backgroundColor: wasRemovedFromOriginal
                    ? 'rgba(249, 115, 22, 0.14)'
                    : 'rgba(99, 102, 241, 0.08)',
                  color: wasRemovedFromOriginal ? '#fdba74' : '#a5b4fc',
                  cursor: justiceData?.isSigned ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.2rem',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  transition: 'all 0.2s',
                  opacity: justiceData?.isSigned ? 0.6 : 1
                }}
                title={justiceData?.isSigned ? 'השבצ״ק חתום ונעול' : 'משבצת פנויה - לחץ לשיבוץ עצמי'}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <UserPlus size={14} color={wasRemovedFromOriginal ? '#fb923c' : 'var(--primary-color)'} />
                  <span>משבצת פנויה #{idx + 1} – לחץ למילוי</span>
                </div>
                {wasRemovedFromOriginal && (
                  <span style={{ fontSize: '0.72rem', color: '#fb923c' }}>
                    (הוסר מהשבצ״ק המקורי: {s.originalName})
                  </span>
                )}
              </div>
            );
          }

          const isMine = isSlotOwnedByMe(s);
          const isSoldierDeviation = Boolean(
            s.editedBySoldier &&
            (normalizeName(s.name) !== normalizeName(s.originalName || '') ||
              (s.originalDepartment && normalizeName(s.department) !== normalizeName(s.originalDepartment)))
          );

          const bgColor = isSoldierDeviation ? 'rgba(249, 115, 22, 0.22)' : 'rgba(16, 185, 129, 0.18)';
          const borderColor = isSoldierDeviation ? 'rgba(249, 115, 22, 0.55)' : 'rgba(16, 185, 129, 0.4)';
          const accentColor = isSoldierDeviation ? '#f97316' : '#10B981';
          const nameColor = isSoldierDeviation ? '#fb923c' : '#34d399';
          const deptColor = isSoldierDeviation ? '#fed7aa' : '#a7f3d0';

          return (
            <div
              key={idx}
              onClick={() => handleSlotClick(dayIdx, shiftTime, idx, s, day.shortName, dayDateStr)}
              style={{
                padding: '0.5rem',
                borderRadius: '6px',
                backgroundColor: bgColor,
                border: `1px solid ${borderColor}`,
                borderRight: `3px solid ${accentColor}`,
                cursor: isMine && !justiceData?.isSigned ? 'pointer' : 'not-allowed',
                transition: 'all 0.2s',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexWrap: 'wrap',
                gap: '0.35rem',
                opacity: isMine ? 1 : 0.88
              }}
              title={
                isMine
                  ? 'המשמרת שלך — לחץ כדי להסיר את עצמך במידת הצורך'
                  : `משמרת של ${s.name} (${s.department}) — נעול לעריכה`
              }
            >
              <span style={{ fontWeight: 600, color: nameColor }}>{s.name}</span>
              <span style={{ fontSize: '0.75rem', opacity: 0.85, color: deptColor }}>({s.department})</span>
              {isSoldierDeviation && (
                <span style={{ fontSize: '0.68rem', backgroundColor: 'rgba(249, 115, 22, 0.28)', color: '#fed7aa', padding: '0.05rem 0.35rem', borderRadius: '4px', border: '1px solid rgba(249, 115, 22, 0.5)' }}>
                  שינוי עצמי
                </span>
              )}
              {isMine && !justiceData?.isSigned ? (
                <Edit3 size={13} style={{ opacity: 0.75, marginRight: '4px', color: nameColor }} />
              ) : (
                <Lock size={12} style={{ opacity: 0.55, marginRight: '4px', color: deptColor }} />
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="animate-fade-in" style={{ maxWidth: '1100px', margin: '0 auto', padding: '1.5rem 1rem', direction: 'rtl' }}>
      {/* כותרת ראשית + פס זיהוי נעול */}
      <div className="glass-panel" style={{ textAlign: 'center', marginBottom: '1.5rem', padding: '1.5rem', borderColor: 'rgba(99, 102, 241, 0.4)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.65rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
          <CalendarDays size={28} color="var(--primary-color)" />
          <h2 style={{ margin: 0, fontSize: '1.7rem' }}>לוח תורנויות שבועי ועדכון תורנים</h2>
          <span style={{
            fontSize: '1rem',
            padding: '0.25rem 0.9rem',
            borderRadius: '20px',
            backgroundColor: 'rgba(99, 102, 241, 0.25)',
            color: '#a5b4fc',
            border: '1px solid rgba(99, 102, 241, 0.5)',
            fontWeight: 'bold',
            boxShadow: '0 0 12px rgba(99, 102, 241, 0.25)'
          }}>
            {weekDisplay}
          </span>
        </div>

        {/* תג החייל הנעול על המכשיר (ללא אפשרות החלפת משתמש) */}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.55rem', backgroundColor: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(16, 185, 129, 0.35)', padding: '0.35rem 0.9rem', borderRadius: '20px', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
          <Smartphone size={15} color="#34d399" />
          <span style={{ fontSize: '0.9rem', color: '#a7f3d0' }}>
            מכשיר נעול למשתמש: <strong style={{ color: '#34d399' }}>{verifiedSoldier.name}</strong> ({verifiedSoldier.department})
          </span>
          <span style={{ fontSize: '0.72rem', color: '#94a3b8', display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
            <Lock size={11} /> איפוס ע״י מנהל בלבד
          </span>
        </div>

        <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem', margin: 0, maxWidth: '750px', marginInline: 'auto', lineHeight: '1.5' }}>
          ניתן לשבץ את עצמך <strong>במשבצת פנויה בלבד</strong> או להסיר את עצמך ממשמרת שלך. משמרות של חיילים אחרים נעולות לעריכה, ושינוי עצמי ששונה מהשבצ״ק המקורי מסומן בכתום לבקרת המנהל.
        </p>

        {justiceData?.isSigned && (
          <div style={{ marginTop: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', backgroundColor: 'rgba(245, 158, 11, 0.18)', color: '#fbbf24', padding: '0.35rem 0.9rem', borderRadius: '6px', border: '1px solid rgba(245, 158, 11, 0.45)', fontSize: '0.88rem', fontWeight: 600 }}>
            <Lock size={15} /> השבצ״ק לשבוע זה כבר נחתם והועבר לטבלת הצדק (צפייה בלבד)
          </div>
        )}

        {toast && (
          <div
            className="animate-fade-in"
            style={{
              marginTop: '0.75rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              backgroundColor:
                toast.type === 'error'
                  ? 'rgba(239, 68, 68, 0.2)'
                  : toast.type === 'warning'
                  ? 'rgba(249, 115, 22, 0.2)'
                  : 'rgba(16, 185, 129, 0.2)',
              color:
                toast.type === 'error'
                  ? '#fca5a5'
                  : toast.type === 'warning'
                  ? '#fdba74'
                  : '#34d399',
              padding: '0.4rem 0.95rem',
              borderRadius: '6px',
              border: `1px solid ${
                toast.type === 'error'
                  ? 'rgba(239, 68, 68, 0.45)'
                  : toast.type === 'warning'
                  ? 'rgba(249, 115, 22, 0.5)'
                  : 'rgba(16, 185, 129, 0.4)'
              }`,
              fontSize: '0.88rem',
              fontWeight: 600
            }}
          >
            {toast.type === 'error' ? <AlertCircle size={16} /> : toast.type === 'warning' ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
            <span>{toast.text}</span>
          </div>
        )}
      </div>

      {/* הודעה אם עדיין לא הופעל לוח */}
      {(!justiceData || !justiceData.schedule || justiceData.schedule.length === 0) ? (
        <div className="glass-panel" style={{ textAlign: 'center', padding: '3rem 1.5rem', color: 'var(--text-secondary)' }}>
          <AlertCircle size={48} color="var(--primary-color)" style={{ marginBottom: '1rem', opacity: 0.8 }} />
          <h3 style={{ color: 'var(--text-primary)', marginBottom: '0.5rem' }}>לוח התורנויות טרם פורסם לשבוע זה</h3>
          <p style={{ maxWidth: '500px', margin: '0 auto', fontSize: '0.95rem' }}>
            אנא המתן שמנהל התורנויות יפרסם את השבצ״ק השבועי.
          </p>
        </div>
      ) : (
        <div className="glass-panel" style={{ padding: '1rem', width: '100%' }}>
          {/* מקרא צבעים */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: '#a5b4fc', backgroundColor: 'rgba(99, 102, 241, 0.12)', padding: '0.3rem 0.7rem', borderRadius: '6px', border: '1px solid rgba(99, 102, 241, 0.35)', fontWeight: 500 }}>
              <span style={{ width: '9px', height: '9px', borderRadius: '50%', backgroundColor: '#6366f1', display: 'inline-block' }}></span>
              מקווקוות = פנויה למילוי
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: '#34d399', backgroundColor: 'rgba(16, 185, 129, 0.12)', padding: '0.3rem 0.7rem', borderRadius: '6px', border: '1px solid rgba(16, 185, 129, 0.35)', fontWeight: 500 }}>
              <span style={{ width: '9px', height: '9px', borderRadius: '50%', backgroundColor: '#10B981', display: 'inline-block' }}></span>
              ירוקה = שבצ״ק מקורי / מאושר
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: '#fb923c', backgroundColor: 'rgba(249, 115, 22, 0.14)', padding: '0.3rem 0.7rem', borderRadius: '6px', border: '1px solid rgba(249, 115, 22, 0.45)', fontWeight: 500 }}>
              <span style={{ width: '9px', height: '9px', borderRadius: '50%', backgroundColor: '#f97316', display: 'inline-block' }}></span>
              כתומה = שינוי עצמי (שונה מהשבצ״ק המקורי)
            </span>
          </div>

          {/* טבלת השיבוץ השבועי */}
          <div style={{ overflowX: 'auto', backgroundColor: 'rgba(0,0,0,0.2)', padding: '0.5rem', borderRadius: '8px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'center', fontSize: '0.9rem' }}>
              <thead>
                <tr style={{ backgroundColor: 'rgba(255,255,255,0.05)', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.75rem', borderBottom: '1px solid rgba(255,255,255,0.1)', width: '20%' }}>יום ותאריך</th>
                  <th style={{ padding: '0.75rem', borderBottom: '1px solid rgba(255,255,255,0.1)', width: '40%' }}>משמרת בוקר ☀️</th>
                  <th style={{ padding: '0.75rem', borderBottom: '1px solid rgba(255,255,255,0.1)', width: '40%' }}>משמרת ערב 🌙</th>
                </tr>
              </thead>
              <tbody>
                {(justiceData?.schedule || []).map((day, dayIdx) => {
                  const dayDateStr = day.dateStr || formatDayDate(day.shortName, justiceData.startDate);
                  return (
                    <tr key={dayIdx}>
                      <td style={{ padding: '0.75rem 0.5rem', borderBottom: '1px solid rgba(255,255,255,0.05)', fontWeight: 'bold', verticalAlign: 'middle', width: '20%' }}>
                        <div style={{ fontSize: '1.05rem', color: day.isWeekend ? '#fbbf24' : 'var(--text-primary)' }}>{day.shortName}</div>
                        {dayDateStr && (
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 'normal', marginTop: '2px' }}>
                            {dayDateStr}
                          </div>
                        )}
                      </td>

                      <td style={{ padding: '0.4rem', borderBottom: '1px solid rgba(255,255,255,0.05)', borderLeft: '1px solid rgba(255,255,255,0.05)', verticalAlign: 'top' }}>
                        {renderShiftColumn(day, dayIdx, 'morning', dayDateStr)}
                      </td>

                      <td style={{ padding: '0.4rem', borderBottom: '1px solid rgba(255,255,255,0.05)', verticalAlign: 'top' }}>
                        {renderShiftColumn(day, dayIdx, 'evening', dayDateStr)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* מודאל שיבוץ עצמי / הסרה עצמית בלבד */}
      {activeSlotModal && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.82)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 99999,
            padding: '1rem',
            direction: 'rtl'
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveSlotModal(null);
          }}
        >
          <div
            className="glass-panel animate-fade-in"
            style={{
              maxWidth: '430px',
              width: '100%',
              backgroundColor: '#1e293b',
              border: '2px solid rgba(99, 102, 241, 0.5)',
              borderRadius: '16px',
              padding: '1.75rem',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.1rem', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '0.75rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--primary-color)' }}>
                <UserPlus size={20} />
                {activeSlotModal.mode === 'assign_self' ? 'שיבוץ עצמי למשבצת פנויה' : 'עדכון המשמרת שלך'}
              </h3>
              <button
                type="button"
                onClick={() => setActiveSlotModal(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '1.35rem', padding: '0.2rem' }}
              >
                ✕
              </button>
            </div>

            <div style={{ backgroundColor: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', padding: '0.75rem 1rem', borderRadius: '8px', marginBottom: '1.15rem', fontSize: '0.9rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span><strong>יום:</strong> {activeSlotModal.dayShortName} {activeSlotModal.dayDateStr && `(${activeSlotModal.dayDateStr})`}</span>
                <span><strong>משמרת:</strong> {activeSlotModal.shiftTime === 'morning' ? 'בוקר ☀️' : 'ערב 🌙'}</span>
              </div>
              <div style={{ borderTop: '1px dashed rgba(255,255,255,0.1)', paddingTop: '0.4rem' }}>
                חייל מאומת: <strong style={{ color: '#34d399' }}>{verifiedSoldier.name}</strong> ({verifiedSoldier.department})
              </div>
            </div>

            {activeSlotModal.mode === 'assign_self' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  האם לשבץ את עצמך (<strong>{verifiedSoldier.name} - {verifiedSoldier.department}</strong>) למשבצת זו?
                  {(normalizeName(activeSlotModal.soldier?.originalName || '') !== verifiedSoldier.name ||
                    (activeSlotModal.soldier?.originalDepartment && normalizeName(activeSlotModal.soldier.originalDepartment) !== verifiedSoldier.department)) && (
                    <span style={{ display: 'block', marginTop: '0.35rem', color: '#fdba74', fontSize: '0.82rem' }}>
                      ⚠️ שיבוץ זה שונה מהשבצ״ק המקורי ולכן יסומן בכתום לבקרת המנהל.
                    </span>
                  )}
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                  <button
                    type="button"
                    onClick={() => setActiveSlotModal(null)}
                    className="btn btn-secondary"
                    style={{ padding: '0.5rem 1rem', fontSize: '0.88rem' }}
                  >
                    ביטול
                  </button>
                  <button
                    type="button"
                    onClick={handleAssignSelfToSlot}
                    className="btn"
                    style={{ padding: '0.5rem 1.2rem', fontSize: '0.9rem', fontWeight: 'bold' }}
                  >
                    שבץ אותי למשבצת זו
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  אתה משובץ כרגע במשמרת זו. אם לא ביצעת את המשמרת או ששובצת בטעות, תוכל להסיר את עצמך ולהחזיר את המשבצת לפנויה.
                </p>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                  <button
                    type="button"
                    onClick={handleClearOwnSlot}
                    className="btn btn-secondary"
                    style={{ padding: '0.5rem 1rem', fontSize: '0.88rem', color: '#fb923c', borderColor: 'rgba(249, 115, 22, 0.5)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <RotateCcw size={14} /> הסר את עצמי מהמשמרת
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSlotModal(null)}
                    className="btn btn-secondary"
                    style={{ padding: '0.5rem 1rem', fontSize: '0.88rem' }}
                  >
                    סגור
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default SoldierWeeklyScreen;

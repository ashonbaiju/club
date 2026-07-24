/* ==========================================================================
   ClubSync - Client Engine & Offline Controller (Monochrome Isolated Portals)
   ========================================================================== */

// --- Constants & Configuration ---
const DEPARTMENTS = [
  'Computer Science', 'Information Technology', 'Mechanical Engineering',
  'Electronics & Comm.', 'Electrical Engineering', 'Civil Engineering',
  'Biotechnology', 'Business Admin.', 'Physics', 'Mathematics'
];

const CLUBS = [
  'Coding Club', 'Robotics Club', 'AI & Data Science', 'Drama & Theatre',
  'Literary & Debating', 'Photography Club', 'Music Society', 'Arts & Crafts',
  'Astronomy Club', 'Eco Warriors', 'Formula Student', 'Cybersecurity Guild',
  'WebDev Pioneers', 'Aeromodelling', 'Chess Masters', 'Entrepreneurship Cell',
  'Bio-Informatics Club', 'Anime & Manga Society', 'Dance Club', 'Social Service League'
];

const FIRST_NAMES = ['Aarav', 'Sarah', 'Kabir', 'Elena', 'Arjun', 'Sophia', 'Rohan', 'Mia', 'Sai', 'Olivia', 'John', 'Priya', 'David', 'Ananya', 'Michael', 'Emily', 'Vikram', 'Chloe', 'Aditya', 'Emma'];
const LAST_NAMES = ['Sharma', 'Smith', 'Patel', 'Miller', 'Verma', 'Jones', 'Nair', 'Davis', 'Reddy', 'Garcia', 'Kumar', 'Rodriguez', 'Joshi', 'Wilson', 'Gupta', 'Martinez', 'Rao', 'Taylor', 'Singh', 'Thomas'];

// --- Application State ---
let db = null;
let isOnline = true;
let studentsList = [];
let attendanceLogs = [];
let pendingSyncQueue = [];
let activePortal = 'gateway'; // gateway | student | instructor | company | college
let currentStudentId = null;
let notifications = [
  { id: 1, type: 'warning', title: 'Low Attendance Alert', desc: 'Sarah Miller (CS) has fallen below 75% in Coding Club.', time: '10 mins ago', read: false },
  { id: 2, type: 'success', title: 'Roster Sync Completed', desc: 'Instructor uploaded logs for Drama & Theatre.', time: '1 hr ago', read: false },
  { id: 3, type: 'info', title: 'Next Session Scheduled', desc: 'Robotics Club session set for tomorrow at 11:30 AM.', time: '4 hrs ago', read: true }
];

// --- Initialization ---
document.addEventListener('DOMContentLoaded', async () => {
  initLucide();
  await initDatabase();
  setupEventListeners();
  updateOnlineStatus(navigator.onLine);
  
  // Register service worker if available
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js')
        .then(reg => console.log('Service Worker registered successfully!', reg.scope))
        .catch(err => console.error('Service Worker registration failed:', err));
    });
  }
});

function initLucide() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// --- IndexedDB Client Layer ---
function initDatabase() {
  return new Promise((resolve) => {
    const request = indexedDB.open('ClubSyncDB', 1);
    
    request.onerror = (e) => {
      console.warn('IndexedDB failed to open, falling back to LocalStorage mock.', e);
      initLocalStorageFallback();
      resolve();
    };
    
    request.onupgradeneeded = (e) => {
      const dbInstance = e.target.result;
      if (!dbInstance.objectStoreNames.contains('students')) {
        dbInstance.createObjectStore('students', { keyPath: 'id' });
      }
      if (!dbInstance.objectStoreNames.contains('attendance')) {
        dbInstance.createObjectStore('attendance', { keyPath: 'id' });
      }
      if (!dbInstance.objectStoreNames.contains('meta')) {
        dbInstance.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    
    request.onsuccess = async (e) => {
      db = e.target.result;
      console.log('IndexedDB initialised.');
      await loadDatabaseData();
      resolve();
    };
  });
}

function initLocalStorageFallback() {
  db = {
    isFallback: true,
    get: (store, key) => JSON.parse(localStorage.getItem(`db_${store}_${key}`)),
    put: (store, data) => localStorage.setItem(`db_${store}_${data.id || data.key}`, JSON.stringify(data)),
    getAll: (store) => {
      const results = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith(`db_${store}_`)) {
          results.push(JSON.parse(localStorage.getItem(key)));
        }
      }
      return results;
    },
    clearStore: (store) => {
      const keysToRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith(`db_${store}_`)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach(k => localStorage.removeItem(k));
    }
  };
  loadDatabaseData();
}

async function loadDatabaseData() {
  let initialSetupDone = false;
  
  if (db.isFallback) {
    initialSetupDone = localStorage.getItem('db_initialised') === 'true';
  } else {
    initialSetupDone = await getMeta('initialised');
  }
  
  if (!initialSetupDone) {
    console.log('Generating seed mock records...');
    generateMockRoster();
    generateMockAttendanceLogs();
    
    // Save to Database
    if (db.isFallback) {
      studentsList.forEach(s => db.put('students', s));
      attendanceLogs.forEach(log => db.put('attendance', log));
      localStorage.setItem('db_initialised', 'true');
    } else {
      const tx = db.transaction(['students', 'attendance', 'meta'], 'readwrite');
      studentsList.forEach(s => tx.objectStore('students').put(s));
      attendanceLogs.forEach(log => tx.objectStore('attendance').put(log));
      tx.objectStore('meta').put({ key: 'initialised', value: true });
    }
  } else {
    // Read from DB
    if (db.isFallback) {
      studentsList = db.getAll('students');
      attendanceLogs = db.getAll('attendance');
    } else {
      studentsList = await getAllFromStore('students');
      attendanceLogs = await getAllFromStore('attendance');
    }
  }

  refreshPendingSyncQueue();
  populateDropdownFilters();
  renderNotifications();
}

function getAllFromStore(storeName) {
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });
}

function getMeta(key) {
  return new Promise((resolve) => {
    const tx = db.transaction('meta', 'readonly');
    const store = tx.objectStore('meta');
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => resolve(null);
  });
}

// --- Mock Generators ---
function generateMockRoster() {
  studentsList = [];
  for (let i = 1; i <= 100; i++) {
    const dept = DEPARTMENTS[Math.floor(Math.random() * DEPARTMENTS.length)];
    const shuffledClubs = [...CLUBS].sort(() => 0.5 - Math.random());
    const enrolledClubsCount = Math.floor(Math.random() * 3) + 1;
    const enrolledClubs = shuffledClubs.slice(0, enrolledClubsCount);
    
    const id = `S100${i.toString().padStart(3, '0')}`;
    const name = `${FIRST_NAMES[Math.floor(Math.random() * FIRST_NAMES.length)]} ${LAST_NAMES[Math.floor(Math.random() * LAST_NAMES.length)]}`;
    
    studentsList.push({ id, name, department: dept, clubs: enrolledClubs });
  }
  
  // Enforce Sarah Miller parameters
  studentsList[0].name = "Sarah Miller";
  studentsList[0].department = "Computer Science";
  studentsList[0].clubs = ['Coding Club', 'Robotics Club', 'Music Society'];
}

function generateMockAttendanceLogs() {
  attendanceLogs = [];
  const today = new Date();
  
  for (let d = 1; d <= 12; d++) {
    const logDate = new Date();
    logDate.setDate(today.getDate() - d);
    const dateString = logDate.toISOString().split('T')[0];
    const dayClubs = [...CLUBS].slice((d * 2) % 15, ((d * 2) % 15) + 3);
    
    dayClubs.forEach(club => {
      const clubMembers = studentsList.filter(s => s.clubs.includes(club));
      clubMembers.forEach(student => {
        const rand = Math.random();
        let status = 'Present';
        if (student.name === "Sarah Miller" && club === 'Coding Club') {
          status = rand > 0.35 ? 'Absent' : 'Present';
        } else if (rand > 0.86) {
          status = 'Absent';
        } else if (rand > 0.78) {
          status = 'Excused';
        }
        
        attendanceLogs.push({
          id: `LOG_${dateString}_${club.replace(/\s+/g, '')}_${student.id}`,
          studentId: student.id,
          studentName: student.name,
          department: student.department,
          club: club,
          date: dateString,
          session: 'Session 1 (09:00 AM)',
          status: status,
          syncStatus: 'synced'
        });
      });
    });
  }
}

// --- Sync Control Queue ---
function refreshPendingSyncQueue() {
  pendingSyncQueue = attendanceLogs.filter(log => log.syncStatus === 'pending');
  
  const instrBadge = document.getElementById('sync-instructor-badge');
  const compPendingText = document.getElementById('company-pending-syncs');
  
  if (pendingSyncQueue.length > 0) {
    if (instrBadge) {
      instrBadge.classList.remove('hidden');
      instrBadge.innerText = pendingSyncQueue.length;
    }
    if (compPendingText) compPendingText.innerText = pendingSyncQueue.length;
  } else {
    if (instrBadge) instrBadge.classList.add('hidden');
    if (compPendingText) compPendingText.innerText = '0';
  }
}

// --- Portal Navigation (Isolated Pagers) ---
function enterPortal(portalId) {
  activePortal = portalId;
  
  // Hide gateway
  document.getElementById('gateway-screen').classList.add('hidden');
  // Show workspace
  document.getElementById('app-workspace').classList.remove('hidden');
  
  // Hide all panels
  document.querySelectorAll('.panel-view').forEach(p => p.classList.add('hidden'));
  // Show target panel
  document.getElementById(`${portalId}-panel`).classList.remove('hidden');
  
  // Configure Profile badges and workspace title based on portal
  const workspaceTitle = document.getElementById('workspace-title');
  const profileName = document.getElementById('profile-name');
  const profileRole = document.getElementById('current-role-badge');
  const profileAvatar = document.getElementById('profile-avatar');

  if (portalId === 'student') {
    workspaceTitle.innerHTML = 'Student<span>Portal</span>';
    profileName.innerText = 'Sarah Miller';
    profileRole.innerText = 'CS Student';
    profileAvatar.innerText = 'SM';
    
    // Default currentStudentId to Sarah Miller
    const sarah = studentsList.find(s => s.name === "Sarah Miller") || studentsList[0];
    currentStudentId = sarah.id;
    document.getElementById('student-selector').value = sarah.id;
  } else if (portalId === 'instructor') {
    workspaceTitle.innerHTML = 'Instructor<span>Desk</span>';
    profileName.innerText = 'Alex Carter';
    profileRole.innerText = 'Instructor';
    profileAvatar.innerText = 'AC';
  } else if (portalId === 'company') {
    workspaceTitle.innerHTML = 'Company<span>Admin</span>';
    profileName.innerText = 'Elena Rostova';
    profileRole.innerText = 'Director';
    profileAvatar.innerText = 'ER';
  } else if (portalId === 'college') {
    workspaceTitle.innerHTML = 'Academic<span>Audit</span>';
    profileName.innerText = 'Dr. Arthur Pendelton';
    profileRole.innerText = 'Dean';
    profileAvatar.innerText = 'AP';
  }

  renderActivePortalData();
  showToast(`Entered ${portalId.toUpperCase()} Portal`, 'info');
}

function returnToGateway() {
  activePortal = 'gateway';
  
  // Hide workspace, show gateway
  document.getElementById('app-workspace').classList.add('hidden');
  document.getElementById('gateway-screen').classList.remove('hidden');
  
  showToast('Returned to main selection screen', 'info');
}

function renderActivePortalData() {
  if (activePortal === 'student') {
    renderStudentPortal();
  } else if (activePortal === 'instructor') {
    renderInstructorPanel();
  } else if (activePortal === 'company') {
    renderCompanyPortal();
  } else if (activePortal === 'college') {
    renderCollegePortal();
  }
}

// --- Student Portal Operations ---
function renderStudentPortal() {
  const selectedStudent = studentsList.find(s => s.id === currentStudentId);
  if (!selectedStudent) return;

  const studentLogs = attendanceLogs.filter(log => log.studentId === currentStudentId);
  const totalClubs = selectedStudent.clubs.length;
  
  const totalClasses = studentLogs.length;
  const attendedCount = studentLogs.filter(l => l.status === 'Present').length;
  const excusedCount = studentLogs.filter(l => l.status === 'Excused').length;
  const attendanceRate = totalClasses > 0 ? ((attendedCount + excusedCount * 0.5) / totalClasses * 100).toFixed(1) : '100.0';

  document.getElementById('student-overall-percentage').innerText = `${attendanceRate}%`;
  document.getElementById('student-clubs-enrolled').innerText = totalClubs;
  document.getElementById('student-sessions-count').innerText = `${attendedCount} / ${totalClasses}`;
  document.getElementById('student-absence-breakdown').innerText = `${totalClasses - attendedCount - excusedCount} Absent, ${excusedCount} Excused`;

  // Draw circular gauges
  const clubsGrid = document.getElementById('student-clubs-grid');
  clubsGrid.innerHTML = '';

  selectedStudent.clubs.forEach(club => {
    const clubLogs = studentLogs.filter(l => l.club === club);
    const cTotal = clubLogs.length;
    const cAttended = clubLogs.filter(l => l.status === 'Present').length;
    const cExcused = clubLogs.filter(l => l.status === 'Excused').length;
    const rate = cTotal > 0 ? Math.round(((cAttended + cExcused * 0.5) / cTotal) * 100) : 100;
    
    const strokeDashOffset = 188.5 - (188.5 * rate) / 100;

    const card = document.createElement('div');
    card.className = 'card club-stat-card';
    card.innerHTML = `
      <div class="club-gauge-box">
        <svg class="gauge-svg" viewBox="0 0 72 72">
          <circle class="gauge-bg" cx="36" cy="36" r="30" />
          <circle class="gauge-val" cx="36" cy="36" r="30" style="stroke-dasharray: 188.5; stroke-dashoffset: ${strokeDashOffset};" />
        </svg>
        <span class="gauge-text">${rate}%</span>
      </div>
      <div class="club-card-details">
        <span class="club-card-title">${club}</span>
        <span class="club-card-meta">${cAttended} Present / ${cTotal} Total Sessions</span>
        <span class="status-check-text">
          <i data-lucide="${rate >= 75 ? 'check-circle' : 'alert-circle'}" style="width: 14px; height: 14px;"></i>
          ${rate >= 75 ? 'Academic Cleared' : 'Below 75% Limit'}
        </span>
      </div>
    `;
    clubsGrid.appendChild(card);
  });

  // History logs list
  const tbody = document.getElementById('student-logs-tbody');
  tbody.innerHTML = '';

  const sortedStudentLogs = [...studentLogs].sort((a,b) => new Date(b.date) - new Date(a.date));
  
  if (sortedStudentLogs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center">No attendance history logged yet.</td></tr>`;
  } else {
    sortedStudentLogs.forEach(log => {
      const tr = document.createElement('tr');
      let statusClass = log.status.toLowerCase();
      tr.innerHTML = `
        <td>${formatDateString(log.date)}</td>
        <td><strong>${log.club}</strong></td>
        <td>${log.session}</td>
        <td><span class="status-pill ${statusClass}">${log.status}</span></td>
        <td>${log.syncStatus === 'synced' ? 'Cloud Backup' : 'Local Offline Cache'}</td>
      `;
      tbody.appendChild(tr);
    });
  }
  
  initLucide();
}

// --- Instructor Portal Operations ---
function renderInstructorPanel() {
  const club = document.getElementById('instructor-club-select').value;
  const dept = document.getElementById('instructor-dept-select').value;
  const date = document.getElementById('instructor-date-select').value;
  const slot = document.getElementById('instructor-session-select').value;

  let filteredRoster = studentsList.filter(s => s.clubs.includes(club));
  if (dept !== 'all') {
    filteredRoster = filteredRoster.filter(s => s.department === dept);
  }

  document.getElementById('roster-student-count').innerText = `${filteredRoster.length} Students Selectable`;

  const tbody = document.getElementById('instructor-roster-tbody');
  tbody.innerHTML = '';

  if (filteredRoster.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted" style="padding: 30px 0;">No students matching criteria are enrolled in ${club}.</td></tr>`;
    return;
  }

  // Group students by department
  const groupedByDept = {};
  filteredRoster.forEach(student => {
    if (!groupedByDept[student.department]) {
      groupedByDept[student.department] = [];
    }
    groupedByDept[student.department].push(student);
  });

  // Render department grouped sections
  Object.keys(groupedByDept).sort().forEach(deptName => {
    const studentsInDept = groupedByDept[deptName];
    
    // Roster Group Department Divider Header
    const deptHeaderTr = document.createElement('tr');
    deptHeaderTr.className = 'dept-section-row';
    deptHeaderTr.innerHTML = `
      <td colspan="5">
        <div class="dept-row-title">
          <i data-lucide="folder" style="width:14px; height:14px; margin-right:6px; display:inline-block; vertical-align:middle;"></i>
          <strong>${deptName}</strong>
          <span class="dept-count">(${studentsInDept.length} students)</span>
        </div>
      </td>
    `;
    tbody.appendChild(deptHeaderTr);

    // Roster Student Rows
    studentsInDept.forEach(student => {
      const logId = `LOG_${date}_${club.replace(/\s+/g, '')}_${student.id}`;
      const logMatch = attendanceLogs.find(l => l.id === logId);
      const activeStatus = logMatch ? logMatch.status : '';

      const tr = document.createElement('tr');
      tr.className = 'student-roster-row';
      tr.setAttribute('data-student-id', student.id);
      tr.innerHTML = `
        <td class="roll-number-td"><strong>${student.id}</strong></td>
        <td>${student.name}</td>
        <td>${student.department}</td>
        <td>
          <div class="attendance-control-group" data-status="${activeStatus}">
            <button class="attendance-opt-btn opt-present" onclick="setRosterStatus(this, 'Present')">Present</button>
            <button class="attendance-opt-btn opt-absent" onclick="setRosterStatus(this, 'Absent')">Absent</button>
            <button class="attendance-opt-btn opt-excused" onclick="setRosterStatus(this, 'Excused')">Excused</button>
          </div>
        </td>
        <td class="status-badge-td">
          ${activeStatus ? `<span class="status-pill ${activeStatus.toLowerCase()}">${activeStatus}</span>` : `<span class="status-pill text-muted">Unmarked</span>`}
        </td>
      `;

      // Bind row click cycling (excluding clicking directly on segmented buttons)
      tr.addEventListener('click', (e) => {
        if (!e.target.closest('.attendance-control-group')) {
          cycleStudentStatus(tr);
        }
      });

      tbody.appendChild(tr);
    });
  });

  initLucide();
}

function cycleStudentStatus(tr) {
  const container = tr.querySelector('.attendance-control-group');
  let currentStatus = container.getAttribute('data-status') || '';
  
  let nextStatus = 'Present';
  if (currentStatus === 'Present') nextStatus = 'Absent';
  else if (currentStatus === 'Absent') nextStatus = 'Excused';
  else if (currentStatus === 'Excused') nextStatus = ''; // cycle back to unmarked

  container.setAttribute('data-status', nextStatus);
  
  const badgeTd = tr.querySelector('.status-badge-td');
  if (nextStatus) {
    badgeTd.innerHTML = `<span class="status-pill ${nextStatus.toLowerCase()}">${nextStatus}</span>`;
  } else {
    badgeTd.innerHTML = `<span class="status-pill text-muted">Unmarked</span>`;
  }
  
  document.getElementById('unsaved-roster-banner').classList.remove('hidden');
  
  // Visual click pulse effect
  tr.classList.add('row-pulse');
  setTimeout(() => tr.classList.remove('row-pulse'), 150);
}

function setRosterStatus(btn, status) {
  const container = btn.parentElement;
  container.setAttribute('data-status', status);
  
  const badgeTd = container.parentElement.nextElementSibling;
  badgeTd.innerHTML = `<span class="status-pill ${status.toLowerCase()}">${status}</span>`;
  
  document.getElementById('unsaved-roster-banner').classList.remove('hidden');
}

async function saveCurrentInstructorAttendance() {
  const club = document.getElementById('instructor-club-select').value;
  const session = document.getElementById('instructor-session-select').value;
  const date = document.getElementById('instructor-date-select').value;

  if (!date) {
    showToast('Please select a valid session date first.', 'warning');
    return;
  }

  const rows = document.querySelectorAll('#instructor-roster-tbody tr');
  let savedCount = 0;

  for (const row of rows) {
    const studentId = row.getAttribute('data-student-id');
    if (!studentId) continue;

    const student = studentsList.find(s => s.id === studentId);
    const container = row.querySelector('.attendance-control-group');
    const status = container.getAttribute('data-status');

    if (!status) continue; 

    const logId = `LOG_${date}_${club.replace(/\s+/g, '')}_${studentId}`;
    const logData = {
      id: logId,
      studentId: studentId,
      studentName: student.name,
      department: student.department,
      club: club,
      date: date,
      session: session,
      status: status,
      syncStatus: isOnline ? 'synced' : 'pending'
    };

    const existingIndex = attendanceLogs.findIndex(l => l.id === logId);
    if (existingIndex > -1) {
      attendanceLogs[existingIndex] = logData;
    } else {
      attendanceLogs.push(logData);
    }

    if (db.isFallback) {
      db.put('attendance', logData);
    } else {
      const tx = db.transaction('attendance', 'readwrite');
      await tx.objectStore('attendance').put(logData);
    }
    savedCount++;
  }

  if (savedCount === 0) {
    showToast('Roster is empty or no attendance marks were set.', 'warning');
    return;
  }

  document.getElementById('unsaved-roster-banner').classList.add('hidden');
  refreshPendingSyncQueue();

  if (isOnline) {
    showToast(`Attendance synced to cloud database. Saved ${savedCount} records.`, 'success');
  } else {
    showToast(`Saved ${savedCount} attendance logs offline in local IndexedDB.`, 'warning');
    notifications.unshift({
      id: Date.now(),
      type: 'warning',
      title: 'Offline Updates Saved',
      desc: `Instructor cached ${savedCount} items. Auto-sync active.`,
      time: 'Just now',
      read: false
    });
    renderNotifications();
  }
  
  renderActivePortalData();
}

function bulkMarkRoster(status) {
  const controls = document.querySelectorAll('.attendance-control-group');
  if (controls.length === 0) return;
  
  controls.forEach(ctrl => {
    ctrl.setAttribute('data-status', status);
    const badgeTd = ctrl.parentElement.nextElementSibling;
    badgeTd.innerHTML = `<span class="status-pill ${status.toLowerCase()}">${status}</span>`;
  });
  
  document.getElementById('unsaved-roster-banner').classList.remove('hidden');
  showToast(`Marked all listed students as ${status}`, 'info');
}

// --- Company Admin Operations ---
function renderCompanyPortal() {
  document.getElementById('company-total-uploads').innerText = attendanceLogs.length;
  
  const totalLogs = attendanceLogs.length;
  const attendedLogs = attendanceLogs.filter(l => l.status === 'Present').length;
  const excusedLogs = attendanceLogs.filter(l => l.status === 'Excused').length;
  const globalPercentage = totalLogs > 0 ? ((attendedLogs + excusedLogs * 0.5) / totalLogs * 100).toFixed(1) : '82.4';
  document.getElementById('company-avg-participation').innerText = `${globalPercentage}%`;

  const fDept = document.getElementById('filter-dept').value;
  const fClub = document.getElementById('filter-club').value;
  const fStatus = document.getElementById('filter-status').value;
  const fStartDate = document.getElementById('filter-start-date').value;
  const fEndDate = document.getElementById('filter-end-date').value;

  let queryLogs = [...attendanceLogs];

  if (fDept !== 'all') queryLogs = queryLogs.filter(l => l.department === fDept);
  if (fClub !== 'all') queryLogs = queryLogs.filter(l => l.club === fClub);
  if (fStatus !== 'all') queryLogs = queryLogs.filter(l => l.status === fStatus);
  if (fStartDate) queryLogs = queryLogs.filter(l => new Date(l.date) >= new Date(fStartDate));
  if (fEndDate) queryLogs = queryLogs.filter(l => new Date(l.date) <= new Date(fEndDate));

  queryLogs.sort((a,b) => new Date(b.date) - new Date(a.date));
  document.getElementById('company-logs-count').innerText = `${queryLogs.length} Records Match`;

  const tbody = document.getElementById('company-logs-tbody');
  tbody.innerHTML = '';

  if (queryLogs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted" style="padding: 24px;">No records match the matrix query.</td></tr>`;
    return;
  }

  queryLogs.forEach(log => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${log.studentId}</td>
      <td><strong>${log.studentName}</strong></td>
      <td>${log.department}</td>
      <td>${log.club}</td>
      <td>${formatDateString(log.date)}</td>
      <td><span class="status-pill ${log.status.toLowerCase()}">${log.status}</span></td>
      <td>
        <span style="display:inline-flex; align-items:center; gap:6px; font-weight:700; font-size:0.75rem;">
          <span style="width:6px; height:6px; border-radius:50%; background-color:var(--text-primary); ${log.syncStatus === 'synced' ? '' : 'border:1px dashed var(--text-secondary); background:none;'}"></span>
          ${log.syncStatus === 'synced' ? 'Synced' : 'Offline'}
        </span>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function forwardDataToCollege() {
  showToast('Forwarding formatted records to college databases...', 'info');
  setTimeout(() => {
    showToast('Success: Attendance logs pushed to College Academic Audit system.', 'success');
    notifications.unshift({
      id: Date.now(),
      type: 'info',
      title: 'Logs Pushed to College',
      desc: 'Attendance summaries dispatched to College Department heads.',
      time: 'Just now',
      read: false
    });
    renderNotifications();
  }, 1200);
}

// --- College Tutor Operations ---
function renderCollegePortal() {
  const studentStats = [];
  studentsList.forEach(student => {
    const studentLogs = attendanceLogs.filter(log => log.studentId === student.id);
    const total = studentLogs.length;
    if (total === 0) return;

    const attended = studentLogs.filter(l => l.status === 'Present').length;
    const excused = studentLogs.filter(l => l.status === 'Excused').length;
    const rate = Math.round(((attended + excused * 0.5) / total) * 100);
    
    if (rate < 75) {
      studentStats.push({
        id: student.id,
        name: student.name,
        department: student.department,
        clubs: student.clubs.join(', '),
        rate: rate
      });
    }
  });

  document.getElementById('low-attendance-count-badge').innerText = `${studentStats.length} Students Flagged`;

  const tbody = document.getElementById('college-low-attendance-tbody');
  tbody.innerHTML = '';

  if (studentStats.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">All active students satisfy the academic target threshold.</td></tr>`;
  } else {
    studentStats.sort((a,b) => a.rate - b.rate);
    studentStats.forEach(student => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${student.name}</strong></td>
        <td>${student.department}</td>
        <td><span class="text-muted" style="font-size:0.75rem">${student.clubs}</span></td>
        <td><strong>${student.rate}%</strong></td>
        <td>
          <button class="btn btn-outline" style="padding: 4px 8px; font-size:0.72rem" onclick="triggerParentAlert('${student.name}', ${student.rate})">
            Alert Tutor
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });
  }

  // Department Rates
  const deptList = document.getElementById('department-stats-list');
  deptList.innerHTML = '';

  DEPARTMENTS.forEach((dept, index) => {
    const deptLogs = attendanceLogs.filter(l => l.department === dept);
    const total = deptLogs.length;
    const attended = deptLogs.filter(l => l.status === 'Present').length;
    const excused = deptLogs.filter(l => l.status === 'Excused').length;
    
    const rate = total > 0 ? Math.round(((attended + excused * 0.5) / total) * 100) : (80 + (index % 3) * 4);

    const item = document.createElement('div');
    item.className = 'dept-progress-item';
    item.innerHTML = `
      <div class="dept-progress-info">
        <span>${dept}</span>
        <span>${rate}% avg</span>
      </div>
      <div class="dept-bar-outer">
        <div class="dept-bar-inner" style="width: ${rate}%;"></div>
      </div>
    `;
    deptList.appendChild(item);
  });
}

function triggerParentAlert(studentName, rate) {
  showToast(`Low attendance warning sent to ${studentName}'s College Tutor & Parents.`, 'success');
}

// --- Sync Engine Operations ---
async function syncPendingLogs() {
  if (pendingSyncQueue.length === 0) {
    return;
  }

  const spinner = document.getElementById('sync-instructor-spinner');
  if (spinner) spinner.classList.add('animate-spin');

  showToast(`Auto-syncing ${pendingSyncQueue.length} offline attendance records...`, 'info');

  setTimeout(async () => {
    if (db.isFallback) {
      attendanceLogs.forEach(log => {
        if (log.syncStatus === 'pending') {
          log.syncStatus = 'synced';
          db.put('attendance', log);
        }
      });
    } else {
      const tx = db.transaction('attendance', 'readwrite');
      const store = tx.objectStore('attendance');
      for (const log of pendingSyncQueue) {
        log.syncStatus = 'synced';
        await store.put(log);
      }
    }

    refreshPendingSyncQueue();
    if (spinner) spinner.classList.remove('animate-spin');
    
    notifications.unshift({
      id: Date.now(),
      type: 'success',
      title: 'Auto-Sync Active',
      desc: 'Local IndexedDB logs synchronized to central cloud.',
      time: 'Just now',
      read: false
    });
    
    showToast('IndexedDB sync complete. System is up to date.', 'success');
    renderNotifications();
    renderActivePortalData();
  }, 1000);
}

function updateOnlineStatus(online) {
  isOnline = online;
  const statusBadge = document.getElementById('connection-status');
  const banner = document.getElementById('offline-alert-banner');
  const offlineBtnIcon = document.getElementById('toggle-offline-icon');
  const offlineBtnSpan = document.querySelector('#toggle-offline-btn span');
  
  if (isOnline) {
    statusBadge.className = 'status-badge';
    statusBadge.querySelector('.status-text').innerText = 'Online';
    banner.classList.add('hidden');
    
    if (offlineBtnIcon) {
      offlineBtnIcon.setAttribute('data-lucide', 'wifi-off');
      offlineBtnSpan.innerText = 'Simulate Offline';
    }
    
    syncPendingLogs();
  } else {
    statusBadge.className = 'status-badge offline';
    statusBadge.querySelector('.status-text').innerText = 'Offline Mode';
    banner.classList.remove('hidden');
    
    if (offlineBtnIcon) {
      offlineBtnIcon.setAttribute('data-lucide', 'wifi');
      offlineBtnSpan.innerText = 'Connect Online';
    }
    
    showToast('Switched to Offline mode. Local saving active.', 'warning');
  }
  
  initLucide();
  refreshPendingSyncQueue();
}

// --- Notification Drawer ---
function renderNotifications() {
  const dropdownList = document.getElementById('notification-list');
  const badgeCount = document.getElementById('notification-count');
  
  dropdownList.innerHTML = '';
  const unreadCount = notifications.filter(n => !n.read).length;
  badgeCount.innerText = unreadCount;
  
  if (unreadCount === 0) {
    badgeCount.classList.add('hidden');
  } else {
    badgeCount.classList.remove('hidden');
  }

  if (notifications.length === 0) {
    dropdownList.innerHTML = `<div class="text-center text-muted" style="padding: 20px;">No alerts.</div>`;
    return;
  }

  notifications.forEach(n => {
    const item = document.createElement('div');
    item.className = `dropdown-item ${n.read ? '' : 'unread'}`;
    item.onclick = () => { n.read = true; renderNotifications(); };

    let icon = 'info';
    if (n.type === 'warning') icon = 'alert-triangle';
    else if (n.type === 'success') icon = 'check-circle';

    item.innerHTML = `
      <div class="dropdown-item-icon">
        <i data-lucide="${icon}" style="width:14px; height:14px;"></i>
      </div>
      <div class="dropdown-item-content">
        <span class="dropdown-item-title">${n.title}</span>
        <span class="dropdown-item-desc">${n.desc}</span>
        <span class="dropdown-item-time">${n.time}</span>
      </div>
    `;
    dropdownList.appendChild(item);
  });
  
  initLucide();
}

// --- SheetJS Exporter ---
function exportExcelSheet(data, filename) {
  if (typeof XLSX === 'undefined') {
    showToast('Excel exporter library not loaded.', 'error');
    return;
  }

  if (data.length === 0) {
    showToast('No record logs to export.', 'warning');
    return;
  }

  const excelPayload = data.map(item => ({
    'Student ID': item.studentId,
    'Student Name': item.studentName,
    'Department': item.department,
    'Enrolled Club': item.club,
    'Logged Date': item.date,
    'Slot': item.session,
    'Attendance Status': item.status,
    'Database Status': item.syncStatus === 'synced' ? 'Synced Cloud' : 'Local Offline Cache'
  }));

  const ws = XLSX.utils.json_to_sheet(excelPayload);
  const colWidths = [
    { wch: 12 }, { wch: 20 }, { wch: 24 }, { wch: 22 }, { wch: 14 }, { wch: 24 }, { wch: 18 }, { wch: 22 }
  ];
  ws['!cols'] = colWidths;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Attendance Logs');

  XLSX.writeFile(wb, `${filename}.xlsx`);
  showToast(`Excel spreadsheet generated: ${filename}.xlsx`, 'success');
}

function exportInstructorView() {
  const club = document.getElementById('instructor-club-select').value;
  const dept = document.getElementById('instructor-dept-select').value;
  const date = document.getElementById('instructor-date-select').value;

  const currentRosterLogs = attendanceLogs.filter(log => log.club === club && log.date === date);
  if (currentRosterLogs.length === 0) {
    let templates = studentsList.filter(s => s.clubs.includes(club));
    if (dept !== 'all') templates = templates.filter(s => s.department === dept);
    
    const formattedTemplates = templates.map(t => ({
      studentId: t.id,
      studentName: t.name,
      department: t.department,
      club: club,
      date: date || 'N/A',
      session: 'Session 1',
      status: 'Unmarked',
      syncStatus: 'draft'
    }));
    exportExcelSheet(formattedTemplates, `Template_${club.replace(/\s+/g, '')}_Roster`);
  } else {
    exportExcelSheet(currentRosterLogs, `Roster_${club.replace(/\s+/g, '')}_${date}`);
  }
}

function exportStudentLogsView() {
  const sLogs = attendanceLogs.filter(l => l.studentId === currentStudentId);
  const student = studentsList.find(s => s.id === currentStudentId);
  exportExcelSheet(sLogs, `Attendance_${student.name.replace(/\s+/g, '_')}_Logs`);
}

function exportCompanyLogsView() {
  const fDept = document.getElementById('filter-dept').value;
  const fClub = document.getElementById('filter-club').value;
  const fStatus = document.getElementById('filter-status').value;
  
  let logs = [...attendanceLogs];
  if (fDept !== 'all') logs = logs.filter(l => l.department === fDept);
  if (fClub !== 'all') logs = logs.filter(l => l.club === fClub);
  if (fStatus !== 'all') logs = logs.filter(l => l.status === fStatus);
  
  exportExcelSheet(logs, `Company_Master_Attendance_Audit`);
}

function exportCollegeAuditView() {
  exportExcelSheet(attendanceLogs, `College_Wide_Compliance_Report`);
}

// --- Toast Manager ---
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast`;
  
  let icon = 'info';
  if (type === 'success') icon = 'check-circle';
  else if (type === 'error') icon = 'alert-octagon';
  else if (type === 'warning') icon = 'alert-triangle';

  toast.innerHTML = `
    <i data-lucide="${icon}" class="toast-icon"></i>
    <span>${message}</span>
  `;
  
  container.appendChild(toast);
  initLucide();

  setTimeout(() => {
    toast.style.transition = 'all 0.3s ease';
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// --- Event Handlers Setup ---
function setupEventListeners() {
  // Bind Portal entry cards on Gateway
  document.querySelectorAll('.portal-card').forEach(card => {
    card.addEventListener('click', () => {
      const portal = card.getAttribute('data-portal');
      enterPortal(portal);
    });
  });

  // Back button switch portal
  document.getElementById('header-back-btn').addEventListener('click', () => {
    returnToGateway();
  });

  // Offline simulation toggle
  document.getElementById('toggle-offline-btn').addEventListener('click', () => {
    updateOnlineStatus(!isOnline);
  });
  
  document.getElementById('sync-now-banner-btn').addEventListener('click', () => {
    if (!isOnline) {
      showToast('Cannot sync while offline. Connect online first.', 'warning');
    } else {
      syncPendingLogs();
    }
  });

  // Notification bell dropdown
  const bell = document.getElementById('notification-bell');
  const dropdown = document.getElementById('notification-dropdown');
  
  bell.addEventListener('click', (e) => {
    e.stopPropagation();
    dropdown.classList.toggle('hidden');
  });

  document.addEventListener('click', () => {
    dropdown.classList.add('hidden');
  });

  document.getElementById('clear-notifications-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    notifications = [];
    renderNotifications();
    showToast('Notifications cleared.', 'info');
  });

  // Theme toggle
  document.getElementById('theme-toggle').addEventListener('click', () => {
    const body = document.body;
    body.classList.toggle('light-theme');
    body.classList.toggle('dark-theme');
    
    const sunIcon = document.querySelector('.theme-icon-sun');
    const moonIcon = document.querySelector('.theme-icon-moon');
    
    sunIcon.classList.toggle('hidden');
    moonIcon.classList.toggle('hidden');
    showToast('Theme switched.', 'info');
  });

  // Student panel switcher
  document.getElementById('student-selector').addEventListener('change', (e) => {
    currentStudentId = e.target.value;
    renderStudentPortal();
  });

  // Instructor panel filters
  document.getElementById('instructor-club-select').addEventListener('change', renderInstructorPanel);
  document.getElementById('instructor-dept-select').addEventListener('change', renderInstructorPanel);
  document.getElementById('instructor-date-select').addEventListener('change', renderInstructorPanel);
  document.getElementById('instructor-session-select').addEventListener('change', renderInstructorPanel);
  
  // Instructor actions
  document.getElementById('save-attendance-btn').addEventListener('click', saveCurrentInstructorAttendance);
  document.getElementById('bulk-present-btn').addEventListener('click', () => bulkMarkRoster('Present'));
  document.getElementById('bulk-absent-btn').addEventListener('click', () => bulkMarkRoster('Absent'));
  document.getElementById('sync-instructor-btn').addEventListener('click', () => {
    if (!isOnline) {
      showToast('Cannot sync attendance while offline.', 'error');
    } else {
      syncPendingLogs();
    }
  });
  
  // Export actions
  document.getElementById('export-instructor-btn').addEventListener('click', exportInstructorView);
  document.getElementById('download-student-excel').addEventListener('click', exportStudentLogsView);
  document.getElementById('export-company-btn').addEventListener('click', exportCompanyLogsView);
  document.getElementById('export-college-btn').addEventListener('click', exportCollegeAuditView);

  // Company filtering matrix changes
  const filterInputs = ['filter-dept', 'filter-club', 'filter-status', 'filter-start-date', 'filter-end-date'];
  filterInputs.forEach(id => {
    document.getElementById(id).addEventListener('change', renderCompanyPortal);
  });
  
  document.getElementById('clear-filters-btn').addEventListener('click', () => {
    document.getElementById('filter-dept').value = 'all';
    document.getElementById('filter-club').value = 'all';
    document.getElementById('filter-status').value = 'all';
    document.getElementById('filter-start-date').value = '';
    document.getElementById('filter-end-date').value = '';
    renderCompanyPortal();
    showToast('Matrix filters reset.', 'info');
  });

  document.getElementById('company-forward-btn').addEventListener('click', forwardDataToCollege);

  // College settings save
  document.getElementById('save-digest-settings-btn').addEventListener('click', () => {
    const isChecked = document.getElementById('digest-active-toggle').checked;
    const frequency = document.getElementById('digest-frequency').value;
    showToast(`Saved. Frequency: ${frequency}. Active: ${isChecked}`, 'success');
  });

  // Set default date for instructor as today
  const todayStr = new Date().toISOString().split('T')[0];
  document.getElementById('instructor-date-select').value = todayStr;
}

// Populate filters dynamically
function populateDropdownFilters() {
  const instrClub = document.getElementById('instructor-club-select');
  const compClub = document.getElementById('filter-club');
  
  CLUBS.forEach(club => {
    const opt1 = document.createElement('option');
    opt1.value = club;
    opt1.innerText = club;
    instrClub.appendChild(opt1);

    const opt2 = document.createElement('option');
    opt2.value = club;
    opt2.innerText = club;
    compClub.appendChild(opt2);
  });

  const instrDept = document.getElementById('instructor-dept-select');
  const compDept = document.getElementById('filter-dept');

  DEPARTMENTS.forEach(dept => {
    const opt1 = document.createElement('option');
    opt1.value = dept;
    opt1.innerText = dept;
    instrDept.appendChild(opt1);

    const opt2 = document.createElement('option');
    opt2.value = dept;
    opt2.innerText = dept;
    compDept.appendChild(opt2);
  });
}

function formatDateString(str) {
  if (!str) return '';
  const parts = str.split('-');
  if (parts.length !== 3) return str;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${parts[2]} ${months[parseInt(parts[1])-1]} ${parts[0]}`;
}

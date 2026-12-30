/* ================= Helpers ================= */
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => new Date().toISOString().slice(0, 10);
const yesterday = () => new Date(Date.now() - 864e5).toISOString().slice(0, 10);
const shuffleArr = a => {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const RANKS = ['Rising Learner', 'Focused Learner', 'Study Ace', 'Exam Ninja'];
const TITLES = { overview: 'Overview', study: 'Study Zone', game: 'Game Zone', ml: 'ML Insights', badges: 'Badges & Profile' };
const SESSION_SIZE = 5;
/* ===== SUPABASE SETTINGS: paste your two values here (see setup steps) ===== */
const SUPABASE_URL = 'https://dxhggbveriqulkhemwmm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_wXt1oD0WOYiwR1LCuC_LUg_4yNhO6Sc';
const EMAIL_DOMAIN = 'gmail.com'; // users never see this; it is only needed by the login system
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

function fresh(name = '') {
  return { name, xp: 0, studyMin: 0, todayMin: 0, todayDate: today(),
           sessions: 0, streak: 0, last: '', custom: [], mastered: {},
           tasks: [], notes: '', exam: '', target: 60, mlRun: false, puzzleWin: false };
}

/* ================= Current user state ================= */
let currentUser = null, currentId = null, KEY = '', state = fresh('');
let saveTimer = null;
function save() {
  if (!currentUser) return;
  localStorage.setItem(KEY, JSON.stringify(state));   // local copy, in case the internet drops
  clearTimeout(saveTimer);
  saveTimer = setTimeout(pushToCloud, 400);            // send to Supabase shortly after each change
}
function commit() { save(); renderAll(); }
async function pushToCloud() {
  if (!currentId) return;
  const { error } = await sb.from('progress').upsert({
    user_id: currentId, username: currentUser, data: state, updated_at: new Date().toISOString()
  });
  if (error) console.error('Could not save progress:', error.message);
}
async function loadFromCloud() {
  const { data, error } = await sb.from('progress').select('data').eq('user_id', currentId).maybeSingle();
  if (error) { console.error('Could not load progress:', error.message); return null; }
  return data ? data.data : null;
}
function rollDay() { if (state.todayDate !== today()) { state.todayDate = today(); state.todayMin = 0; } }
function touchActivity() {
  const t = today();
  if (state.last === t) return;
  state.streak = state.last === yesterday() ? state.streak + 1 : 1;
  state.last = t;
}
function knownCount() { return allQuestions().filter(x => state.mastered[x.id]).length; }
function doneTasks() { return state.tasks.filter(t => t.done).length; }

/* ================= Login / create account / logout ================= */
const emailFor = u => u + '@' + EMAIL_DOMAIN;
function msg(id, text, isErr = true) {
  $(id).textContent = text;
  $(id).style.color = isErr ? 'var(--red)' : 'var(--ok)';
}
function showLoginForm() {
  $('loginForm').hidden = false;
  $('signupForm').hidden = true;
  $('loginMsg').textContent = '';
  $('signupMsg').textContent = '';
}
$('goSignup').onclick = e => {
  e.preventDefault();
  $('loginForm').hidden = true; $('signupForm').hidden = false; $('signupMsg').textContent = '';
};
$('goLogin').onclick = e => { e.preventDefault(); showLoginForm(); };

$('loginBtn').onclick = async () => {
  const u = $('loginUser').value.trim().toLowerCase();
  const p = $('loginPass').value;
  if (!u || !p) return msg('loginMsg', 'Enter your username and password.');
  msg('loginMsg', 'Logging in...', false);
  const { data, error } = await sb.auth.signInWithPassword({ email: emailFor(u), password: p });
  if (error) return msg('loginMsg', 'Wrong username or password.');
  await enterApp(u, data.user.id);
};
$('loginPass').onkeydown = e => { if (e.key === 'Enter') $('loginBtn').click(); };

$('signupBtn').onclick = async () => {
  const u = $('signupUser').value.trim().toLowerCase();
  const p = $('signupPass').value;
  if (!/^[a-z0-9_]{3,20}$/.test(u)) return msg('signupMsg', 'Username: 3 to 20 letters, numbers or underscores.');
  if (p.length < 6) return msg('signupMsg', 'Password must be at least 6 characters.');
  msg('signupMsg', 'Creating account...', false);
  const { data, error } = await sb.auth.signUp({
    email: emailFor(u), password: p, options: { data: { username: u, display_name: u } }
  });
  if (error) {
    const taken = /already|registered|exists/i.test(error.message);
    return msg('signupMsg', taken ? 'That username is already taken.' : error.message);
  }
  if (!data.session) return msg('signupMsg', 'Email confirmation is still on in Supabase. Turn it off (see setup steps).');
  await enterApp(u, data.user.id);
};
$('signupPass').onkeydown = e => { if (e.key === 'Enter') $('signupBtn').click(); };

async function enterApp(u, id) {
  stopPomo();
  currentUser = u; currentId = id;
  KEY = 'studyverse-v2:' + u;
  const remote = await loadFromCloud();
  const local = JSON.parse(localStorage.getItem(KEY) || 'null');
  state = Object.assign(fresh(u), remote || local || {});
  state.name = (state.name || u).split('@')[0];
  ['loginUser', 'loginPass', 'signupUser', 'signupPass'].forEach(f => { $(f).value = ''; });
  document.body.classList.remove('locked');
  rollDay(); save();
  resetPomo();
  startSession(state.topic || '');
  $('notes').value = state.notes;
  renderAll();
  go('badges');
}

async function logout() {
  stopPomo();
  clearTimeout(saveTimer);
  await pushToCloud();            // make sure the last changes are saved
  await sb.auth.signOut();
  currentUser = null; currentId = null; KEY = ''; state = fresh('');
  document.body.classList.add('locked');
  showLoginForm();
}
$('switchBtn').onclick = logout;
$('logoutBtn').onclick = logout;

/* ================= Navigation & profile ================= */
function go(p) {
  document.querySelectorAll('.page').forEach(s => s.classList.toggle('active', s.id === 'page-' + p));
  document.querySelectorAll('.nav button').forEach(b => b.classList.toggle('active', b.dataset.page === p));
  $('pageTitle').textContent = TITLES[p];
}
document.querySelectorAll('.nav button').forEach(b => b.onclick = () => go(b.dataset.page));
$('themeBtn').onclick = () => {
  document.body.classList.toggle('light');
  $('themeBtn').textContent = document.body.classList.contains('light') ? '🌙 Dark Mode' : '☀ Light Mode';
};
$('nameBtn').onclick = () => {
  const n = $('nameIn').value.trim();
  if (!n) return;
  state.name = n; $('nameIn').value = ''; commit();
};
$('resetBtn').onclick = () => {
  if (!currentUser || !confirm('Reset all progress for this account?')) return;
  state = fresh(currentUser); state.name = currentUser;
  resetPomo(); startSession(''); save(); renderAll();
};

/* ================= Revision Quiz ================= */
const BANK = [
  { id: 'n1', topic: 'Networking', q: 'Which OSI layer does TCP work at?', a: 'Transport layer (Layer 4).' },
  { id: 'n2', topic: 'Networking', q: 'What is the difference between TCP and UDP?', a: 'TCP is connection-oriented and reliable. UDP is connectionless and faster, but does not guarantee delivery.' },
  { id: 'n3', topic: 'Networking', q: 'What does DNS do?', a: 'It translates domain names like google.com into IP addresses.' },
  { id: 'n4', topic: 'Networking', q: 'What is the default port for HTTPS?', a: '443.' },
  { id: 'n5', topic: 'Networking', q: 'What does IP stand for in IP address?', a: 'Internet Protocol.' },
  { id: 'n6', topic: 'Networking', q: 'What is the purpose of ARP?', a: 'It maps an IP address to a MAC address on a local network.' },
  { id: 'd1', topic: 'DBMS', q: 'What is Third Normal Form (3NF)?', a: 'Every non-key attribute depends only on the primary key, with no transitive dependency.' },
  { id: 'd2', topic: 'DBMS', q: 'What is the difference between a primary key and a foreign key?', a: 'A primary key uniquely identifies each row in its table. A foreign key links to a primary key in another table.' },
  { id: 'd3', topic: 'DBMS', q: 'What does ACID stand for?', a: 'Atomicity, Consistency, Isolation, Durability.' },
  { id: 'd4', topic: 'DBMS', q: 'What is a candidate key?', a: 'An attribute or set of attributes that could uniquely identify each row in a table.' },
  { id: 'd5', topic: 'DBMS', q: 'What is the difference between DELETE and TRUNCATE?', a: 'DELETE removes rows one at a time and can use a WHERE clause. TRUNCATE removes all rows quickly and cannot be filtered.' },
  { id: 'd6', topic: 'DBMS', q: 'What is a join in SQL?', a: 'A way to combine rows from two or more tables based on a related column.' },
  { id: 'o1', topic: 'Operating System', q: 'What are the 4 conditions for deadlock?', a: 'Mutual exclusion, hold and wait, no preemption, circular wait.' },
  { id: 'o2', topic: 'Operating System', q: 'What is the difference between a process and a thread?', a: 'A process has its own memory space. Threads share memory within the same process.' },
  { id: 'o3', topic: 'Operating System', q: 'What is paging?', a: 'Dividing memory into fixed-size pages (logical) and frames (physical), which avoids external fragmentation.' },
  { id: 'o4', topic: 'Operating System', q: 'What is a context switch?', a: 'Saving the state of one process and loading the state of another so the CPU can switch between them.' },
  { id: 'o5', topic: 'Operating System', q: 'What is the role of the scheduler?', a: 'It decides which ready process gets the CPU next.' },
  { id: 'o6', topic: 'Operating System', q: 'What is virtual memory?', a: 'A technique that lets a program use more memory than is physically available by using disk space as an extension.' },
  { id: 'm1', topic: 'Machine Learning', q: 'What is overfitting?', a: 'When a model learns the training data too closely, including its noise, and performs poorly on new data.' },
  { id: 'm2', topic: 'Machine Learning', q: 'What is the difference between supervised and unsupervised learning?', a: 'Supervised learning uses labelled data. Unsupervised learning finds patterns in unlabelled data.' },
  { id: 'm3', topic: 'Machine Learning', q: 'Why do we use a train/test split?', a: 'To keep some data unseen during training, so we can estimate how the model performs on new data.' },
  { id: 'm4', topic: 'Machine Learning', q: 'What is the difference between classification and regression?', a: 'Classification predicts a category. Regression predicts a continuous number.' },
  { id: 'm5', topic: 'Machine Learning', q: 'What is a feature in machine learning?', a: 'An input variable the model uses to make a prediction.' },
  { id: 'm6', topic: 'Machine Learning', q: 'What does gradient descent do?', a: 'It adjusts model parameters step by step to reduce the loss function.' },
  { id: 'a1', topic: 'Artificial Intelligence', q: 'How are AI, Machine Learning and Deep Learning related?', a: 'AI is the broad goal of intelligent machines. ML is a subset of AI that learns from data. Deep Learning is ML using multi-layer neural networks.' },
  { id: 'a2', topic: 'Artificial Intelligence', q: 'What is a heuristic in search?', a: 'A rule of thumb that estimates how close a state is to the goal, so the search can move faster.' },
  { id: 'a3', topic: 'Artificial Intelligence', q: 'What is the Turing Test?', a: "A test where a judge tries to tell a machine's replies from a human's. Passing it suggests human-like intelligence." },
  { id: 'a4', topic: 'Artificial Intelligence', q: 'What is a rational agent?', a: 'An agent that chooses actions expected to maximise its performance measure, given what it knows.' },
  { id: 'a5', topic: 'Artificial Intelligence', q: 'What is the difference between breadth-first and depth-first search?', a: 'Breadth-first explores level by level and finds the shortest path in unweighted graphs. Depth-first goes as deep as possible before backtracking.' },
  { id: 'a6', topic: 'Artificial Intelligence', q: 'What is natural language processing?', a: 'The field of AI that helps computers understand and generate human language.' },
  { id: 's1', topic: 'Data Science', q: 'What is the difference between mean and median?', a: 'The mean is the average. The median is the middle value and is less affected by outliers.' },
  { id: 's2', topic: 'Data Science', q: 'What is a null hypothesis?', a: 'The default assumption that there is no effect or difference, which a statistical test tries to reject.' },
  { id: 's3', topic: 'Data Science', q: 'What does a correlation of 0 mean?', a: 'There is no linear relationship between the two variables.' },
  { id: 's4', topic: 'Data Science', q: 'What is the standard deviation?', a: 'A measure of how spread out the values are around the mean.' },
  { id: 's5', topic: 'Data Science', q: 'What is a p-value?', a: 'The probability of seeing results at least as extreme as observed, assuming the null hypothesis is true.' },
  { id: 's6', topic: 'Data Science', q: 'What is the difference between a histogram and a bar chart?', a: 'A histogram shows the distribution of continuous data in bins. A bar chart compares categories.' },
  { id: 'p1', topic: 'Python', q: 'What does len() return for a list?', a: 'The number of items in the list.' },
  { id: 'p2', topic: 'Python', q: 'What is the difference between a list and a tuple?', a: 'Lists are mutable (can change). Tuples are immutable (cannot change).' },
  { id: 'p3', topic: 'Python', q: 'What does the with statement do when opening a file?', a: 'It closes the file automatically after the block, even if an error occurs.' },
  { id: 'p4', topic: 'Python', q: 'What is a dictionary in Python?', a: 'A collection of key-value pairs.' },
  { id: 'p5', topic: 'Python', q: 'What does range(5) produce?', a: 'The numbers 0, 1, 2, 3 and 4.' },
  { id: 'p6', topic: 'Python', q: 'What is the difference between == and is?', a: '== compares values. is checks whether two names refer to the same object.' },
  { id: 'cy1', topic: 'Cyber Security', q: 'What does the CIA triad stand for?', a: 'Confidentiality, Integrity, Availability.' },
  { id: 'cy2', topic: 'Cyber Security', q: 'What is phishing?', a: 'A social engineering attack that tricks people into giving away passwords or clicking malicious links, often through fake messages.' },
  { id: 'cy3', topic: 'Cyber Security', q: 'What is the difference between encryption and hashing?', a: 'Encryption is reversible with a key. Hashing is one-way and cannot be reversed.' },
  { id: 'cy4', topic: 'Cyber Security', q: 'What is a firewall?', a: 'A security system that filters network traffic based on rules.' },
  { id: 'cy5', topic: 'Cyber Security', q: 'What is two-factor authentication?', a: 'A login method that needs two different proofs, such as a password and a one-time code.' },
  { id: 'cy6', topic: 'Cyber Security', q: 'What is malware?', a: 'Malicious software designed to damage, disrupt or gain unauthorised access to systems.' }
];

/* The current set of questions. A new set of 5 is drawn every time a topic is chosen. */
let qSession = { topic: '', ids: [], idx: 0, phase: 'ask', typed: '' };

function allQuestions() { return [...BANK, ...state.custom]; }
function allTopics() { return [...new Set(allQuestions().map(x => x.topic))]; }
function startSession(topic) {
  const pool = allQuestions().filter(x => x.topic === topic);
  qSession = {
    topic,
    ids: shuffleArr(pool).slice(0, SESSION_SIZE).map(x => x.id),
    idx: 0, phase: 'ask', typed: ''
  };
  if (currentUser) { state.topic = topic; save(); }
}
function nextQuestion() { qSession.idx++; qSession.phase = 'ask'; qSession.typed = ''; }

function renderQuiz() {
  const topics = allTopics();
  if (!topics.includes(qSession.topic)) startSession(topics[0] || '');
  $('topicSel').innerHTML = topics.map(t => `<option ${t === qSession.topic ? 'selected' : ''}>${esc(t)}</option>`).join('');

  const pool = allQuestions().filter(x => x.topic === qSession.topic);
  $('quizCount').textContent = `${pool.filter(x => state.mastered[x.id]).length} / ${pool.length} known`;

  if (qSession.idx >= qSession.ids.length) {
    $('quizBox').innerHTML = `
      <div class="tag">${esc(qSession.topic)} · Set complete</div>
      <div class="qtext">You finished this set of ${qSession.ids.length} questions.</div>
      <p class="muted">Want to revise again? You will get a new random set.</p>
      <button class="btn primary" id="againBtn">Revise again</button>`;
    $('againBtn').onclick = () => { startSession(qSession.topic); renderQuiz(); };
    return;
  }

  const x = allQuestions().find(q => q.id === qSession.ids[qSession.idx]);
  if (!x) { nextQuestion(); renderQuiz(); return; }
  const asking = qSession.phase === 'ask';

  const body = asking
    ? `<textarea id="qAns" placeholder="Type your answer here..." style="min-height:90px">${esc(qSession.typed)}</textarea>
       <div class="row" style="margin-top:12px"><button class="btn primary" id="showBtn">Show answer</button></div>`
    : `<div class="muted" style="margin-top:14px">Your answer</div>
       <div class="ansbox">${esc(qSession.typed) || '<i class="muted">(no answer typed)</i>'}</div>
       <div class="muted" style="margin-top:12px">Model answer</div>
       <div class="ansbox model">${esc(x.a)}</div>
       <div class="row" style="margin-top:14px">
         <button class="btn primary" id="knowBtn">✅ Know it</button>
         <button class="btn" id="revBtn">🔁 Revise again</button>
       </div>`;

  $('quizBox').innerHTML = `
    <div class="tag">${esc(x.topic)} · Question ${qSession.idx + 1} of ${qSession.ids.length}</div>
    <div class="qtext">${esc(x.q)}</div>
    ${body}
    ${x.id.startsWith('u') ? '<button class="btn small" id="delQ" style="margin-top:12px;color:var(--red)">Delete my question</button>' : ''}`;

  if (asking) {
    $('qAns').oninput = e => { qSession.typed = e.target.value; };
    $('showBtn').onclick = () => { qSession.typed = $('qAns').value.trim(); qSession.phase = 'reveal'; renderQuiz(); };
  } else {
    $('knowBtn').onclick = () => {
      if (!state.mastered[x.id]) { state.mastered[x.id] = true; state.xp += 2; touchActivity(); }
      nextQuestion(); commit();
    };
    $('revBtn').onclick = () => { nextQuestion(); commit(); };
  }
  const del = $('delQ');
  if (del) del.onclick = () => {
    state.custom = state.custom.filter(c => c.id !== x.id);
    qSession.ids.splice(qSession.idx, 1);
    qSession.phase = 'ask'; qSession.typed = '';
    commit();
  };
}

$('topicSel').onchange = e => { startSession(e.target.value); renderQuiz(); };
$('addQBtn').onclick = () => {
  const topic = $('newTopic').value.trim(), q = $('newQ').value.trim(), a = $('newA').value.trim();
  if (!topic || !q || !a) return;
  state.custom.push({ id: 'u' + Date.now(), topic, q, a });
  $('newTopic').value = $('newQ').value = $('newA').value = '';
  startSession(topic);
  commit();
};

/* ================= Pomodoro ================= */
let pomo = { studyLen: 25, breakLen: 5, mode: 'study', secs: 25 * 60, timer: null };
const fmt = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
function drawPomo() {
  $('pomoTime').textContent = fmt(pomo.secs);
  $('pomoMode').textContent = pomo.mode === 'study' ? 'Study' : 'Break';
  $('pomoBtn').textContent = pomo.timer ? 'Pause' : 'Start';
}
function stopPomo() { clearInterval(pomo.timer); pomo.timer = null; }
function resetPomo() {
  stopPomo();
  const p = $('preset').value.split('-').map(Number);
  pomo.studyLen = p[0]; pomo.breakLen = p[1];
  pomo.mode = 'study'; pomo.secs = pomo.studyLen * 60;
  drawPomo();
}
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.4, 0.8].forEach(t => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.2;
      o.connect(g); g.connect(ctx.destination);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.2);
    });
  } catch (e) {}
}
function finishSession() {
  stopPomo(); beep();
  if (pomo.mode === 'study') {
    rollDay();
    state.studyMin += pomo.studyLen; state.todayMin += pomo.studyLen;
    state.sessions += 1; state.xp += pomo.studyLen * 2; touchActivity();
    pomo.mode = 'break'; pomo.secs = pomo.breakLen * 60;
    commit();
  } else {
    pomo.mode = 'study'; pomo.secs = pomo.studyLen * 60;
  }
}
$('pomoBtn').onclick = () => {
  if (pomo.timer) stopPomo();
  else pomo.timer = setInterval(() => {
    pomo.secs--;
    if (pomo.secs <= 0) finishSession();
    drawPomo();
  }, 1000);
  drawPomo();
};
$('pomoReset').onclick = resetPomo;
$('preset').onchange = resetPomo;

/* ================= Daily Study Checklist ================= */
/* A task only shows a tick when the user ticks it. The app cannot check whether the work was done. */
const prio = { High: 0, Medium: 1, Low: 2 };
function renderTasks() {
  const sorted = [...state.tasks].sort((a, b) => prio[a.priority] - prio[b.priority]);
  $('taskList').innerHTML = sorted.map(t => `
    <li class="task ${t.done ? 'done' : ''}">
      <input type="checkbox" class="tick" data-id="${t.id}" ${t.done ? 'checked' : ''} style="width:auto">
      <span class="tt">${esc(t.text)}</span>
      <span class="pill">${esc(t.subject)}</span>
      <span class="pill p-${t.priority}">${t.priority}</span>
      <button class="btn small" data-del="${t.id}">✕</button>
    </li>`).join('') || '<li class="muted">No tasks yet. Add what you need to study today.</li>';
  const done = doneTasks(), total = state.tasks.length;
  $('taskProgress').textContent = `${done}/${total} done`;
  $('taskBar').style.width = total ? (done / total * 100) + '%' : '0%';
}
$('taskList').onchange = e => {
  if (!e.target.classList.contains('tick')) return;
  const t = state.tasks.find(x => String(x.id) === e.target.dataset.id);
  if (t) { t.done = e.target.checked; if (t.done) touchActivity(); commit(); }
};
$('taskList').onclick = e => {
  const id = e.target.dataset.del;
  if (!id) return;
  state.tasks = state.tasks.filter(x => String(x.id) !== id); commit();
};
$('addTaskBtn').onclick = () => {
  const text = $('taskText').value.trim();
  if (!text) return;
  state.tasks.push({ id: Date.now(), text, subject: $('taskSubject').value.trim() || 'General',
                     priority: $('taskPriority').value, done: false });
  $('taskText').value = $('taskSubject').value = '';
  commit();
};

/* ================= Notes, exam, goal ================= */
$('notes').oninput = e => { state.notes = e.target.value; save(); };
$('examDate').onchange = e => { state.exam = e.target.value; commit(); };
$('target').onchange = e => { state.target = Math.max(10, Number(e.target.value) || 60); commit(); };

/* ================= Readiness score ================= */
$('mlBtn').onclick = () => {
  const total = allQuestions().length, known = knownCount();
  const tTotal = state.tasks.length, tDone = doneTasks();
  const qShare = total ? known / total : 0;
  const tShare = tTotal ? tDone / tTotal : 0;
  const sShare = Math.min(1, state.studyMin / 300);
  const score = Math.round((0.4 * qShare + 0.3 * tShare + 0.3 * sShare) * 100);
  state.mlRun = true; commit();
  $('mlOut').innerHTML = `<div style="font-size:48px;font-weight:600">${score}%</div>`;
};

/* ================= Game Zone ================= */
function winGame() {
  if (state.puzzleWin) return;
  state.puzzleWin = true;
  commit();
}

/* ---- Mini Sudoku: a new random puzzle each time ---- */
let SOL = [], PUZ = [];
function makeSolution() {
  const base = [[1,2,3,4],[3,4,1,2],[2,1,4,3],[4,3,2,1]];
  const perm = shuffleArr([1,2,3,4]);
  let g = base.map(row => row.map(v => perm[v - 1]));
  const rows = shuffleArr([[0,1],[2,3]]).flatMap(b => shuffleArr(b));
  g = rows.map(r => g[r]);
  const cols = shuffleArr([[0,1],[2,3]]).flatMap(s => shuffleArr(s));
  return g.map(row => cols.map(c => row[c]));
}
/* Counts solutions of a grid (0 = empty). Stops early at `limit`. */
function countSolutions(grid, limit = 2) {
  const g = grid.map(r => [...r]);
  let count = 0;
  function ok(r, c, v) {
    for (let i = 0; i < 4; i++) if (g[r][i] === v || g[i][c] === v) return false;
    const br = r - (r % 2), bc = c - (c % 2);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) if (g[br + i][bc + j] === v) return false;
    return true;
  }
  function rec() {
    let r = -1, c = -1;
    outer: for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      if (!g[i][j]) { r = i; c = j; break outer; }
    }
    if (r < 0) { count++; return; }
    for (let v = 1; v <= 4 && count < limit; v++) {
      if (ok(r, c, v)) { g[r][c] = v; rec(); g[r][c] = 0; }
    }
  }
  rec();
  return count;
}
/* Blanks out cells while keeping exactly one solution. */
function makePuzzle(solution, blanks = 8) {
  const puz = solution.map(r => [...r]);
  let removed = 0;
  for (const k of shuffleArr(Array.from({ length: 16 }, (_, i) => i))) {
    if (removed >= blanks) break;
    const r = Math.floor(k / 4), c = k % 4;
    const keep = puz[r][c];
    puz[r][c] = 0;
    if (countSolutions(puz) === 1) removed++;
    else puz[r][c] = keep;
  }
  return puz;
}
function renderSudoku() {
  let html = '';
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    const v = PUZ[r][c];
    html += v ? `<div class="sc given">${v}</div>`
              : `<input class="sc" maxlength="1" inputmode="numeric" data-r="${r}" data-c="${c}">`;
  }
  $('sudoku').innerHTML = html;
}
function newSudoku() {
  SOL = makeSolution();
  PUZ = makePuzzle(SOL, 8);
  $('sudMsg').textContent = '';
  renderSudoku();
}
$('sudCheck').onclick = () => {
  let ok = true;
  document.querySelectorAll('#sudoku input').forEach(inp => {
    const good = Number(inp.value) === SOL[+inp.dataset.r][+inp.dataset.c];
    inp.classList.toggle('bad', !good);
    if (!good) ok = false;
  });
  if (ok) { $('sudMsg').textContent = 'Solved! Puzzle Solver unlocked.'; winGame(); }
  else $('sudMsg').textContent = 'Some cells are wrong. Red cells need another try.';
};
$('sudReset').onclick = newSudoku;

/* ---- Concept Match: 4 random pairs from the bank each round ---- */
const PAIR_BANK = [
  ['TCP', 'Reliable, connection-oriented transport'],
  ['Normalization', 'Removes redundancy in database tables'],
  ['Deadlock', 'Processes wait on each other forever'],
  ['Hashing', 'Maps data to a fixed-size digest'],
  ['Phishing', 'Tricks people into giving up passwords through fake messages'],
  ['Overfitting', 'Model learns noise in training data and fails on new data'],
  ['Primary key', 'Uniquely identifies each row in a table'],
  ['Paging', 'Splits memory into fixed-size pages and frames'],
  ['Heuristic', 'Rule of thumb that estimates how close a state is to the goal'],
  ['Correlation', 'Measures the strength of a linear relationship between variables'],
  ['Encryption', 'Reversible with a key, used to protect data'],
  ['DNS', 'Translates domain names into IP addresses']
];
let PAIRS = [];
let cm = { sel: null, done: [], order: [] };
function renderMatch() {
  $('cmTerms').innerHTML = PAIRS.map((p, i) =>
    `<button class="cmb ${cm.done.includes(i) ? 'ok' : ''} ${cm.sel === i ? 'sel' : ''}" data-term="${i}">${p[0]}</button>`).join('');
  $('cmDefs').innerHTML = cm.order.map(i =>
    `<button class="cmb ${cm.done.includes(i) ? 'ok' : ''}" data-def="${i}">${PAIRS[i][1]}</button>`).join('');
  $('cmCount').textContent = `${cm.done.length} / ${PAIRS.length}`;
}
function shuffleMatch() {
  PAIRS = shuffleArr(PAIR_BANK).slice(0, 4);
  cm = { sel: null, done: [], order: shuffleArr(PAIRS.map((_, i) => i)) };
  $('cmMsg').textContent = '';
  renderMatch();
}
$('cmTerms').onclick = e => {
  const b = e.target.closest('[data-term]');
  if (!b) return;
  const i = +b.dataset.term;
  if (cm.done.includes(i)) return;
  cm.sel = i; $('cmMsg').textContent = ''; renderMatch();
};
$('cmDefs').onclick = e => {
  const b = e.target.closest('[data-def]');
  if (!b) return;
  const d = +b.dataset.def;
  if (cm.done.includes(d)) return;
  if (cm.sel === null) { $('cmMsg').textContent = 'Pick a term first.'; return; }
  if (cm.sel === d) {
    cm.done.push(d); cm.sel = null;
    $('cmMsg').textContent = 'Correct!';
    renderMatch();
    if (cm.done.length === PAIRS.length) {
      $('cmMsg').textContent = 'All matched! Puzzle Solver unlocked.';
      winGame();
    }
  } else {
    cm.sel = null;
    $('cmMsg').textContent = 'Not quite, try again.';
    renderMatch();
  }
};
$('cmReset').onclick = shuffleMatch;

/* ================= Badges ================= */
const BADGES = [
  { icon: '🚀', name: 'First Launch', desc: 'Joined StudyVerse with your name', ok: () => !!state.name },
  { icon: '🗂️', name: 'Card Collector', desc: 'Master 5+ quiz questions', ok: () => knownCount() >= 5 },
  { icon: '⏱️', name: 'Deep Focus', desc: 'Finish 2+ Pomodoro sessions', ok: () => state.sessions >= 2 },
  { icon: '✅', name: 'Task Crusher', desc: 'Complete 3+ study tasks', ok: () => doneTasks() >= 3 },
  { icon: '🧩', name: 'Puzzle Solver', desc: 'Win Sudoku or Concept Match', ok: () => !!state.puzzleWin },
  { icon: '🤖', name: 'ML Analyst', desc: 'Run the Exam Readiness Predictor', ok: () => !!state.mlRun }
];

/* ================= Render everything ================= */
function renderAll() {
  const level = Math.floor(state.xp / 150) + 1, into = state.xp % 150;
  const rank = RANKS[Math.min(level - 1, RANKS.length - 1)];
  const name = (state.name || currentUser || '').split('@')[0];
  $('streak').textContent = state.streak;
  $('chipXp').textContent = state.xp;
  $('sub').textContent = 'Hi, ' + name;
  $('sbLevel').textContent = 'Level ' + level;
  $('sbXp').textContent = state.xp + ' XP';
  $('sbBar').style.width = (into / 150 * 100) + '%';
  $('avatar').textContent = name[0] ? name[0].toUpperCase() : '?';
  $('pName').textContent = name;
  $('pRank').textContent = `Level ${level} · ${rank}`;
  $('pBar').style.width = (into / 150 * 100) + '%';
  $('pXpText').textContent = `${into} / 150 XP to Level ${level + 1}`;

  $('ovLevel').textContent = level;
  $('ovStudy').textContent = state.studyMin + ' min';
  $('ovCards').textContent = knownCount();
  $('ovTasks').textContent = doneTasks();

  const earned = BADGES.filter(b => b.ok()).length;
  $('badgeCount').textContent = `${earned} / ${BADGES.length}`;
  $('badgeGrid').innerHTML = BADGES.map(b => `
    <div class="badge ${b.ok() ? 'on' : 'off'}">
      <div class="bi">${b.icon}</div>
      <div class="bn">${b.name}</div>
      <div class="bd">${b.desc}</div>
    </div>`).join('');

  const t = state.target || 60;
  $('goalText').textContent = `${Math.min(state.todayMin, t)} / ${t} min studied today`;
  $('goalBar').style.width = Math.min(100, state.todayMin / t * 100) + '%';
  $('examDate').value = state.exam;
  $('target').value = state.target;
  if (state.exam) {
    const d = Math.ceil((new Date(state.exam) - new Date(today())) / 864e5);
    $('examText').textContent = d > 0 ? `${d} days left` : d === 0 ? 'Exam today!' : 'Exam date passed';
  } else {
    $('examText').textContent = 'Set an exam date';
  }

  renderQuiz();
  renderTasks();
}

/* ================= Start ================= */
newSudoku();
shuffleMatch();
(async () => {
  const { data } = await sb.auth.getSession();
  if (data.session) {
    const u = data.session.user.user_metadata.username || data.session.user.email.split('@')[0];
    await enterApp(u, data.session.user.id);
  }
})();
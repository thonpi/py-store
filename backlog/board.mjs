#!/usr/bin/env node
// PY Store backlog tool. backlog.json is the only source of truth; board.html is generated from it.
//
//   node backlog/board.mjs                      summary + regenerate board.html
//   node backlog/board.mjs next                 the next story Claude should pick up
//   node backlog/board.mjs set PYS-9 "In Progress"
//   node backlog/board.mjs tick PYS-9 2         toggle sub-task #2 (1-based) done/undone
//   node backlog/board.mjs add P2 bug "Title"   new story/bug/change/task → prints its key
//   node backlog/board.mjs log "What happened"  dated log line
//   node backlog/board.mjs questions            unanswered questions as JSON
//   node backlog/board.mjs answer Q1 "Answer"
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const dir = dirname(fileURLToPath(import.meta.url));
const file = join(dir, 'backlog.json');
const B = JSON.parse(readFileSync(file, 'utf8'));
const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); // Phnom Penh date
const save = () => writeFileSync(file, JSON.stringify(B, null, 2) + '\n');
const find = (key) => {
  const s = B.stories.find((x) => x.key.toLowerCase() === String(key).toLowerCase());
  if (!s) { console.error(`No story ${key}`); process.exit(1); }
  return s;
};
const PRI = { High: 0, Medium: 1, Low: 2 };
const depsDone = (s) => (s.depends_on || []).every((k) => B.stories.find((x) => x.key === k)?.status === 'Done');

function nextForClaude() {
  const open = B.stories.filter((s) => s.owner === 'Claude' && ['In Progress', 'To Do', 'Backlog'].includes(s.status) && depsDone(s));
  const order = { 'In Progress': 0, 'To Do': 1, Backlog: 2 };
  const typeFirst = { bug: 0, story: 1, change: 1, task: 1 };
  return open.sort((a, b) => order[a.status] - order[b.status] || typeFirst[a.type] - typeFirst[b.type] || PRI[a.priority] - PRI[b.priority])[0];
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'set') {
  const s = find(args[0]);
  if (!B.statuses.includes(args[1])) { console.error(`Status must be one of: ${B.statuses.join(', ')}`); process.exit(1); }
  s.status = args[1];
  save();
} else if (cmd === 'tick') {
  const s = find(args[0]);
  const t = s.subtasks[Number(args[1]) - 1];
  if (!t) { console.error('No such sub-task'); process.exit(1); }
  t.done = !t.done;
  save();
} else if (cmd === 'add') {
  const [epic, type, title, description = ''] = args;
  if (!B.epics[epic] || !title) { console.error(`Usage: add <${Object.keys(B.epics).join('|')}> <story|bug|change|task> "Title" ["Description"]`); process.exit(1); }
  const n = Math.max(...B.stories.map((s) => Number(s.key.split('-')[1]))) + 1;
  const key = `${B.prefix}-${n}`;
  B.stories.push({ key, epic, type, status: type === 'bug' ? 'To Do' : 'Backlog', priority: type === 'bug' ? 'High' : 'Medium',
    owner: 'Claude', title, description, subtasks: [], created: today });
  save();
  console.log(key);
} else if (cmd === 'log') {
  B.log.push({ date: today, text: args.join(' ') });
  save();
} else if (cmd === 'questions') {
  console.log(JSON.stringify(B.questions.filter((q) => !q.answer), null, 2));
  process.exit(0);
} else if (cmd === 'answer') {
  const q = B.questions.find((x) => x.id === args[0]);
  if (!q) { console.error('No such question'); process.exit(1); }
  q.answer = args.slice(1).join(' ');
  q.answered = today;
  save();
} else if (cmd === 'next') {
  const s = nextForClaude();
  console.log(s ? JSON.stringify(s, null, 2) : 'Nothing is ready for Claude: everything open is waiting on you or on a dependency.');
  process.exit(0);
} else if (cmd) {
  console.error(`Unknown command ${cmd}`);
  process.exit(1);
}

// ---------- summary ----------
const by = (st) => B.stories.filter((s) => s.status === st);
const subs = B.stories.flatMap((s) => s.subtasks);
console.log(`${B.project}: ${B.stories.length} items · ${B.statuses.map((st) => `${st} ${by(st).length}`).join(' · ')} · sub-tasks ${subs.filter((t) => t.done).length}/${subs.length}`);
for (const [code, name] of Object.entries(B.epics)) {
  const ss = B.stories.filter((s) => s.epic === code);
  console.log(`  ${code.padEnd(4)} ${String(ss.filter((s) => s.status === 'Done').length).padStart(2)}/${String(ss.length).padEnd(2)} done  ${name}`);
}
const line = (s) => `  ${s.key} [${s.owner}] ${s.title}`;
if (by('In Progress').length) console.log('In progress:\n' + by('In Progress').map(line).join('\n'));
if (by('Blocked').length) console.log('Blocked:\n' + by('Blocked').map(line).join('\n'));
if (by('In Review').length) console.log('In review:\n' + by('In Review').map(line).join('\n'));
const yours = B.stories.filter((s) => s.owner === 'You' && !['Done', 'Backlog'].includes(s.status));
if (yours.length) console.log('Waiting on you:\n' + yours.map(line).join('\n'));
const nx = nextForClaude();
console.log(`Next for Claude: ${nx ? `${nx.key} ${nx.title}` : 'nothing ready'}`);
console.log(`Open questions: ${B.questions.filter((q) => !q.answer).length}`);

// ---------- board.html ----------
const data = JSON.stringify(B).replace(/</g, '\\u003c');
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PY Store · Board</title><style>
:root{--ink:#121A2E;--paper:#F4F5F7;--line:#DFE1E6;--fg2:#5E6C84;--coral:#FF6B4A}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 Inter,'Kantumruy Pro',system-ui,sans-serif;background:#fff;color:#172B4D}
header{background:var(--ink);color:#fff;padding:12px 20px;display:flex;gap:16px;align-items:center;flex-wrap:wrap}header b{color:var(--coral)}
.tabs button{background:none;border:0;color:#fff;opacity:.7;font:inherit;padding:6px 10px;border-radius:6px;cursor:pointer}.tabs button.on{opacity:1;background:#1E2A47}
.bar{display:flex;gap:8px;align-items:center;padding:12px 20px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.bar input,.bar select{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:6px}
.stats{margin-left:auto;color:var(--fg2);font-size:13px}
.cols{display:grid;grid-template-columns:repeat(6,minmax(220px,1fr));gap:10px;padding:16px 20px;overflow-x:auto}
.col{background:var(--paper);border-radius:8px;padding:8px;min-height:200px}.col h3{font-size:12px;text-transform:uppercase;color:var(--fg2);margin:4px 6px 10px;letter-spacing:.03em}
.card{background:#fff;border-radius:6px;box-shadow:0 1px 2px rgba(9,30,66,.25);padding:10px;margin-bottom:8px;cursor:pointer;display:block;width:100%;text-align:left;border:0;font:inherit;color:inherit}
.card:hover{background:#FAFBFC}.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.key{color:var(--fg2);font-size:12px}
.epic{font-size:11px;font-weight:700;padding:1px 6px;border-radius:3px}.e-OPS{background:#FFF0B3;color:#7A5D00}.e-P1{background:#DEEBFF;color:#0747A6}.e-P2{background:#E3FCEF;color:#006644}.e-P3{background:#EAE6FF;color:#403294}
.type{font-size:11px;padding:1px 5px;border-radius:3px;background:#EBECF0}.t-bug{background:#FFEBE6;color:#BF2600}.t-change{background:#EAE6FF;color:#403294}
.pri{font-size:11px}.p-High{color:#DE350B}.p-Medium{color:#FF8B00}.p-Low{color:#5E6C84}
.who{margin-left:auto;font-size:11px;background:#DFE1E6;border-radius:10px;padding:1px 7px}.who.You{background:var(--coral);color:#fff}
.mini{height:4px;background:#DFE1E6;border-radius:2px;overflow:hidden;flex:1;min-width:40px}.mini i{display:block;height:100%;background:#36B37E}
.loz{font-size:11px;font-weight:700;text-transform:uppercase;padding:2px 6px;border-radius:3px;background:#DFE1E6;white-space:nowrap}
.s-Done{background:#E3FCEF;color:#006644}.s-InProgress{background:#DEEBFF;color:#0747A6}.s-Blocked{background:#FFEBE6;color:#BF2600}.s-InReview{background:#EAE6FF;color:#403294}
#backlog{padding:16px 20px}details{border:1px solid var(--line);border-radius:8px;margin-bottom:12px}summary{padding:10px 12px;cursor:pointer;display:flex;gap:8px;align-items:center;background:var(--paper);border-radius:8px}
.li{display:flex;gap:10px;align-items:center;padding:8px 12px;border-top:1px solid var(--line);cursor:pointer;width:100%;background:#fff;border-left:0;border-right:0;border-bottom:0;font:inherit;text-align:left}.li:hover{background:#FAFBFC}.li .t{flex:1}
#side{padding:16px 20px;display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(320px,1fr))}#side section{border:1px solid var(--line);border-radius:8px;padding:12px}#side h2{font-size:15px;margin:0 0 8px}
.q{padding:6px 0;border-bottom:1px dashed var(--line)}.q:last-child{border:0}
#dr{position:fixed;top:0;right:0;width:min(520px,100%);height:100%;background:#fff;box-shadow:-8px 0 24px rgba(9,30,66,.2);padding:20px;overflow:auto;transform:translateX(105%);transition:transform .15s}#dr.open{transform:none}
#dr .x{position:absolute;right:14px;top:10px;font-size:22px;border:0;background:none;cursor:pointer}
.st div{display:flex;gap:8px;padding:5px 0;border-bottom:1px solid var(--line)}.desc{white-space:pre-wrap;background:var(--paper);padding:10px;border-radius:6px}
.hide{display:none}
</style></head><body>
<header><div><b>PY</b> Store · Board</div><div class="tabs"><button data-v="board" class="on">Board</button><button data-v="backlog">Backlog</button><button data-v="side">Questions & log</button></div></header>
<div class="bar"><input id="q" placeholder="Search"><select id="ep"><option value="">All epics</option></select><select id="ow"><option value="">Everyone</option><option>You</option><option>Claude</option></select><span class="stats" id="stats"></span></div>
<div id="board" class="cols"></div><div id="backlog" class="hide"></div><div id="side" class="hide"></div>
<aside id="dr" aria-hidden="true"></aside>
<script>
const D=${data};
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
const st={q:'',ep:'',ow:''};const cls=s=>s.replace(/ /g,'');
const prog=s=>{const n=s.subtasks.length,d=s.subtasks.filter(t=>t.done).length;return{n,d,p:n?d/n*100:0}};
const match=s=>(!st.ep||s.epic===st.ep)&&(!st.ow||s.owner===st.ow)&&(!st.q||(s.key+' '+s.title+' '+s.description).toLowerCase().includes(st.q));
Object.entries(D.epics).forEach(([k,v])=>document.getElementById('ep').insertAdjacentHTML('beforeend',\`<option value="\${k}">\${k} · \${esc(v)}</option>\`));
function card(s){const g=prog(s);return \`<button class="card" data-k="\${s.key}"><div class="row"><span class="epic e-\${s.epic}">\${s.epic}</span><span class="type t-\${s.type}">\${s.type}</span><span class="pri p-\${s.priority}">▲ \${s.priority}</span></div>
<div style="margin:6px 0">\${esc(s.title)}</div><div class="row"><span class="key">\${s.key}</span>\${g.n?\`<span class="mini"><i style="width:\${g.p}%"></i></span><span class="key">\${g.d}/\${g.n}</span>\`:''}<span class="who \${s.owner}">\${s.owner}</span></div></button>\`}
function render(){const ss=D.stories.filter(match);
document.getElementById('board').innerHTML=D.statuses.map(c=>{const l=ss.filter(s=>s.status===c);return \`<div class="col"><h3>\${c} \${l.length}</h3>\${l.map(card).join('')}</div>\`}).join('');
document.getElementById('backlog').innerHTML=Object.entries(D.epics).map(([k,v])=>{const l=ss.filter(s=>s.epic===k);if(!l.length)return'';return \`<details open><summary><span class="epic e-\${k}">\${k}</span><b>\${esc(v)}</b><span class="key" style="margin-left:auto">\${l.filter(s=>s.status==='Done').length}/\${l.length} done</span></summary>
\${l.map(s=>{const g=prog(s);return \`<button class="li" data-k="\${s.key}"><span class="key">\${s.key}</span><span class="type t-\${s.type}">\${s.type}</span><span class="t">\${esc(s.title)}</span><span class="key">\${g.n?g.d+'/'+g.n:''}</span><span class="loz s-\${cls(s.status)}">\${s.status}</span><span class="who \${s.owner}">\${s.owner}</span></button>\`}).join('')}</details>\`}).join('');
const all=D.stories.flatMap(s=>s.subtasks);document.getElementById('stats').textContent=\`\${D.stories.filter(s=>s.status==='Done').length}/\${D.stories.length} items done · \${all.filter(t=>t.done).length}/\${all.length} sub-tasks\`;
document.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>open(b.dataset.k));}
document.getElementById('side').innerHTML=\`<section><h2>Open questions</h2>\${D.questions.filter(q=>!q.answer).map(q=>\`<div class="q"><b>\${q.id}</b> <span class="key">\${q.about||''}</span><br>\${esc(q.question)}<br><span class="key">Suggested: \${esc(q.suggested)}</span></div>\`).join('')||'None'}</section>
<section><h2>Answered</h2>\${D.questions.filter(q=>q.answer).map(q=>\`<div class="q"><b>\${q.id}</b> \${esc(q.question)}<br>→ <b>\${esc(q.answer)}</b> <span class="key">\${q.answered||''}</span></div>\`).join('')||'None yet'}</section>
<section><h2>Log</h2>\${D.log.slice().reverse().map(l=>\`<div class="q"><span class="key">\${l.date}</span> \${esc(l.text)}</div>\`).join('')}</section>\`;
function open(k){const s=D.stories.find(x=>x.key===k);const dr=document.getElementById('dr');
dr.innerHTML=\`<button class="x" aria-label="Close">×</button><div class="row"><span class="key">\${s.key}</span><span class="epic e-\${s.epic}">\${s.epic}</span><span class="type t-\${s.type}">\${s.type}</span></div>
<h2>\${esc(s.title)}</h2><div class="row"><span class="loz s-\${cls(s.status)}">\${s.status}</span><span class="pri p-\${s.priority}">▲ \${s.priority}</span><span class="who \${s.owner}">\${s.owner}</span>\${(s.depends_on||[]).length?\`<span class="key">after \${s.depends_on.join(', ')}</span>\`:''}</div>
\${s.description?\`<p class="desc">\${esc(s.description)}</p>\`:''}<b>Sub-tasks</b><div class="st">\${s.subtasks.map((t,i)=>\`<div><span>\${t.done?'✅':'⬜'}</span><span class="key">\${i+1}</span><span>\${esc(t.title)}</span></div>\`).join('')||'<div class="key">None yet</div>'}</div>\`;
dr.classList.add('open');dr.querySelector('.x').onclick=()=>dr.classList.remove('open');history.replaceState(null,'','#'+k)}
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.getElementById('dr').classList.remove('open')});
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('on',x===b));['board','backlog','side'].forEach(v=>document.getElementById(v).classList.toggle('hide',v!==b.dataset.v))});
document.getElementById('q').oninput=e=>{st.q=e.target.value.toLowerCase();render()};document.getElementById('ep').onchange=e=>{st.ep=e.target.value;render()};document.getElementById('ow').onchange=e=>{st.ow=e.target.value;render()};
render();if(location.hash)open(location.hash.slice(1));
</script></body></html>`;
writeFileSync(join(dir, 'board.html'), html);

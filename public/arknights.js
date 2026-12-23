const css = document.createElement('link');
css.rel = 'stylesheet'; css.href = '/arknights.css'; document.head.append(css);
const nav = document.createElement('button');
nav.className = 'nav-item'; nav.dataset.view = 'arknights'; nav.title = 'Arknights';
nav.innerHTML = '<i data-lucide="gamepad-2"></i><span>Arknights</span>';
document.querySelector('.rail nav').append(nav);
const view = document.createElement('section');
view.id = 'arknightsView'; view.className = 'view';
view.innerHTML = `
  <div class="section-heading"><h2>Arknights</h2><span id="akConnection">Disconnected</span></div>
  <div class="ak-toolbar">
    <button data-ak="connect" title="Connect PC client"><i data-lucide="plug"></i>Connect</button>
    <button data-ak="disconnect" title="Release MAA connection"><i data-lucide="unplug"></i>Disconnect</button>
    <button data-ak="force-reset" title="Clear a stuck helper operation"><i data-lucide="rotate-ccw"></i>Reset</button>
    <button data-ak="scan" title="Scan visible operators"><i data-lucide="scan-eye"></i>Scan</button>
    <label class="ak-upload" title="Load battle plan"><i data-lucide="file-up"></i>Load plan<input id="akPlanFile" type="file" accept="application/json,.json"></label>
    <button data-ak="run" title="Run the loaded plan"><i data-lucide="play"></i>Start</button>
    <button data-ak="complete-next" title="Attempt only if the learned account can handle it"><i data-lucide="list-checks"></i>Complete</button>
    <button data-ak="farm" title="Farm current or named stage without refills"><i data-lucide="wheat"></i>Farm</button>
    <button data-ak="base-cycle" title="Collect and rotate base safely"><i data-lucide="building-2"></i>Base</button>
    <button data-ak="stop" title="Stop game control (F8)"><i data-lucide="square"></i>Stop</button>
  </div>
  <div class="ak-farm"><input id="akFarmStage" placeholder="Farm stage, or blank for current"><input id="akFarmTimes" type="number" min="1" max="6" value="1" aria-label="Farm times"></div>
  <p id="akStatus" role="status">PC client</p>
  <div class="ak-columns"><div><img id="akImage" alt="Latest captured Arknights client" hidden><h3>Visible Operators</h3><div id="akRoster">No scan yet</div></div>
  <div><h3>Battle Plan</h3><div id="akPlan">No plan loaded</div><h3>Advisor</h3><div id="akAdvice">Scan a stage or squad</div><h3>Growth</h3><div id="akGrowth">Loading strategy</div><h3>Activity</h3><ol id="akEvents"></ol></div></div>
  <div class="ak-catalog"><h3>Operator Catalog <small id="akCount"></small></h3><input id="akSearch" type="search" placeholder="Search operators, branches, classes" aria-label="Search operators"><div id="akOperators"></div></div>`;
document.querySelector('main').append(view);
const $ = selector => view.querySelector(selector);
const escape = text => String(text ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
nav.onclick = () => {
  document.querySelectorAll('.nav-item').forEach(el=>el.classList.toggle('active',el===nav));
  document.querySelectorAll('.view').forEach(el=>el.classList.toggle('active-view',el===view));
  refresh(); search();
};
async function api(route, body) {
  const response = await fetch('/api/arknights/'+route, body === undefined ? {} : {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Game operation failed');
  return data;
}
let busy = false;
async function action(route, body={}) {
  if (busy && route !== 'stop' && route !== 'disconnect' && route !== 'force-reset') return;
  busy = true; $('#akStatus').textContent = route === 'run' ? 'Preparing squad...' : 'Working...';
  try {
    await api(route,body);
    $('#akStatus').textContent = route === 'run' ? 'Running' : 'Ready';
    if (route === 'scan') { $('#akImage').src='/api/arknights/image?t='+Date.now(); $('#akImage').hidden=false; }
    await refresh();
  } catch(error) {
    $('#akStatus').textContent = /Another game operation is in progress/.test(error.message) ? 'Helper is busy/stuck. Press Reset, then Connect.' : error.message;
  }
  finally { busy=false; }
}
view.querySelectorAll('[data-ak]').forEach(button=>button.onclick=()=>action(button.dataset.ak));
$('[data-ak="farm"]').onclick=()=>action('farm',{stage:$('#akFarmStage').value,times:Number($('#akFarmTimes').value||1)});
$('#akPlanFile').onchange = async event => {
  try { const file=event.target.files[0]; if(file) await action('plan',JSON.parse(await file.text())); }
  catch(error) { $('#akStatus').textContent=error.message; }
};
async function refresh() {
  try {
    const data = await api('status');
    $('#akConnection').textContent = data.running ? 'Playing' : data.connected ? 'Connected' : data.window ? 'Client detected' : 'Client closed';
    $('#akCount').textContent = data.operatorCount;
    $('[data-ak="run"]').disabled = !data.plan || data.running;
    $('[data-ak="disconnect"]').disabled = data.running && !data.connected;
    $('[data-ak="force-reset"]').disabled = false;
    $('[data-ak="complete-next"]').disabled = data.running;
    $('[data-ak="farm"]').disabled = data.running;
    $('[data-ak="base-cycle"]').disabled = data.running;
    if(data.scan) {
      $('#akRoster').innerHTML = data.scan.operators.length ? data.scan.operators.map(op=>`<div class="ak-row"><span>${escape(op.name)}</span><small>${Math.round(op.confidence*100)}%${op.ambiguous?' / form uncertain':''}</small></div>`).join('') : 'No operator names visible';
      if($('#akImage').dataset.capture !== String(data.scan.capturedAt)) {
        $('#akImage').src='/api/arknights/image?t='+data.scan.capturedAt;
        $('#akImage').dataset.capture=String(data.scan.capturedAt);$('#akImage').hidden=false;
      }
    }
    if(data.plan) $('#akPlan').innerHTML = `<strong>${escape({'main_07-01':'7-2: Night of Farewells','main_06-10':'6-11'}[data.plan.stage] || data.plan.stage)}</strong><p>${data.plan.slots} squad slots / ${data.plan.actions} actions</p>`;
    if(data.advice) {
      const next = data.advice.recommendedNext;
      const req = data.advice.visibleRequirement;
      const gaps = data.advice.squadHint?.gaps || [];
      const stage = {'main_07-01':'7-2','main_06-10':'6-11'}[data.plan?.stage] || data.plan?.stage;
      const progress = data.advice.stageProgress?.[stage] || {};
      const step = progress.challengeCleared ? 'Done' : progress.challengePracticePerfect ? 'Real challenge' : progress.normalCleared ? 'Practice challenge' : progress.practicePerfect ? 'Real normal' : 'Practice normal';
      $('#akAdvice').innerHTML = `<div class="ak-row"><span>Policy</span><small>No gacha / no purchases</small></div>
        <div class="ak-row"><span>Roster ceiling</span><small>E${data.advice.ceiling.elite} Lv.${data.advice.ceiling.level}</small></div>
        <div class="ak-row"><span>Visible req</span><small>${req ? `E${req.elite} Lv.${req.level}` : 'Unknown'}</small></div>
        <div class="ak-row"><span>Stage step</span><small>${escape(step)}</small></div>
        <div class="ak-row"><span>Next target</span><small>${next ? escape(next.code) : 'Scan more roster/stages'}</small></div>
        ${gaps.length ? `<p class="ak-note">${escape(gaps.map(g=>`${g.role} ${g.seen}/${g.needed}`).join(' / '))}</p>` : ''}`;
    }
    const strategy = await api('strategy');
    const farm = strategy.farm?.recommended || [];
    const levels = strategy.leveling?.priorities || [];
    const roles = strategy.leveling?.rolePriorities || [];
    $('#akGrowth').innerHTML = `<div class="ak-row"><span>Farm</span><small>${escape(farm[0]?.stage || 'best open LS/CE')}</small></div>
      <div class="ak-row"><span>Base</span><small>${strategy.base?.canManage ? 'collect + rotate' : 'not ready'}</small></div>
      <div class="ak-row"><span>Leveling</span><small>${escape(strategy.leveling?.mode || 'planner')}</small></div>
      <div class="ak-row"><span>Squad rule</span><small>${strategy.progression?.minimumSquadSlots || 12} slots</small></div>
      ${roles.length ? roles.slice(0,5).map(role=>`<div class="ak-row"><span>${escape(role.role)}</span><small>${escape(role.operators.map(op=>op.name).join(', ') || 'need scan')} -> ${escape(role.target)}</small></div>`).join('') : ''}
      ${levels.length ? `<p class="ak-note">${escape(levels.slice(0,4).map(op=>`${op.name} ${op.role} -> ${op.target}`).join(' / '))}</p>` : '<p class="ak-note">Scan operator screens so Lia learns who to build.</p>'}`;
    $('#akEvents').replaceChildren(...data.events.filter(event=>event.message>=10000).slice(-5).map(event=>{
      const el=document.createElement('li');
      const task=event.details.details?.task || event.details.subtask || '';
      el.textContent= /Formation/.test(task) ? 'Selecting squad' : /Battle/.test(task) ? 'Battle action' : event.message===10002 ? 'Task finished' : event.message===10000 ? 'Task stopped with an error' : 'Game update';
      return el;
    }));
  } catch(error) { if(!busy) $('#akStatus').textContent=error.message; }
}
let searchRequest=0;
async function search() {
  const request=++searchRequest;
  try {
    const data=await api('operators?q='+encodeURIComponent($('#akSearch').value));
    if(request!==searchRequest)return;
    $('#akOperators').innerHTML=data.operators.map(op=>`<details><summary>${escape(op.name)} <small>${escape(op.branch)} / ${op.rarity} stars</small></summary><p>${escape((op.tags||[]).join(', '))} / ${escape(op.position)}</p>${op.skills.map((skill,index)=>`<p>S${index+1}: ${escape(skill.levels[0]?.name || skill.id)}</p>`).join('')}</details>`).join('');
  }catch(error){$('#akOperators').textContent=error.message;}
}
let debounce;
$('#akSearch').oninput=()=>{clearTimeout(debounce);debounce=setTimeout(search,250);};
setInterval(()=>{if(view.classList.contains('active-view'))refresh();},3000);
window.lucide?.createIcons();

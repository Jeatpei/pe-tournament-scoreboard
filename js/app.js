import {
  computeStandings,
  createDemoTournament,
  createEliminationTournament,
  createRoundRobinTournament,
  getSportPreset,
  getTournamentPodium,
  recordMatchScore,
  resetMatchScore,
  SPORTS_PRESETS,
} from './tournament.js';
import {
  playBuzzer,
  playLongWhistle,
  playScoreTick,
  playShortWhistle,
  playTripleWhistle,
} from './audio.js';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'pe_tournaments_v1';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const wrap = $('toastWrap');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2400);
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m < 10 ? '0' : ''}${m}:${r < 10 ? '0' : ''}${r}`;
}

/* ---------- App State ---------- */
const state = {
  view: 'tournament',
  tournaments: [],
  activeTournamentId: null,
  editingMatchId: null,
  wakeLock: null,
  wakeLockOn: false,
  deferredInstallPrompt: null,
  // Scoreboard state
  sb: {
    sportId: 'dodgeball',
    linkedTournamentId: null,
    linkedMatchId: null,
    linkedLabel: '',
    swapped: false, // 記錄左右換邊，確保回寫賽程時永遠對準原隊伍！
    teamA: '紅隊',
    teamB: '藍隊',
    scoreA: 0,
    scoreB: 0,
    setsA: 0,
    setsB: 0,
    foulsA: 0,
    foulsB: 0,
    period: 1,
    inningHalf: 'top', // 'top' | 'bottom'
    outs: 0,
    undoStack: [],
    // Timer
    clockMode: 'countdown', // 'countdown' | 'countup'
    clockInitialSec: 300,
    clockSec: 300,
    clockRunning: false,
    clockInterval: null,
  },
};

function getActiveTournament() {
  return state.tournaments.find((t) => t.id === state.activeTournamentId) || state.tournaments[0] || null;
}

/* ---------- Persistence ---------- */
function loadStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.tournaments) && parsed.tournaments.length) {
        state.tournaments = parsed.tournaments;
        state.activeTournamentId = parsed.activeTournamentId || parsed.tournaments[0].id;
        return;
      }
    }
  } catch {
    // fallback to demo
  }
  const demo = createDemoTournament();
  state.tournaments = [demo];
  state.activeTournamentId = demo.id;
  saveStorage();
}

function saveStorage() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        activeTournamentId: state.activeTournamentId,
        tournaments: state.tournaments,
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

/* ---------- View Navigation ---------- */
function switchView(viewId) {
  state.view = viewId;
  document.querySelectorAll('.view-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `view-${viewId}`);
  });
  document.querySelectorAll('.main-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewId);
  });
  if (viewId !== 'scoreboard') {
    document.body.classList.remove('sb-fullscreen');
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------- Render: Tournament View ---------- */
function renderMatchCard(m) {
  const playable = Boolean(m.teamA && m.teamB && !m.isBye);
  const done = m.status === 'completed';
  const winA = done && m.winner === m.teamA;
  const winB = done && m.winner === m.teamB;

  const badgeText = m.isBye
    ? '輪空晉級'
    : done
      ? '已完賽 ✓'
      : playable
        ? '準備開打'
        : '等待晉級';

  return `
    <div class="match-card${done ? ' completed' : ''}${m.isBye ? ' bye' : ''}${m.isThirdPlace ? ' third-place' : ''}">
      <div class="match-top">
        <span>${m.isThirdPlace ? '🥉 季軍戰' : `第 ${m.matchNo} 場`}</span>
        <span>${badgeText}</span>
      </div>
      <div class="match-team-row${winA ? ' winner' : ''}">
        <span class="match-team-name${!m.teamA ? ' tbd' : ''}">${m.teamA ? esc(m.teamA) : m.isBye ? '（輪空）' : '待定'}</span>
        <span class="match-score">${m.scoreA !== null && m.scoreA !== undefined ? m.scoreA : m.isBye && m.teamA ? '晉' : '-'}</span>
      </div>
      <div class="match-team-row${winB ? ' winner' : ''}">
        <span class="match-team-name${!m.teamB ? ' tbd' : ''}">${m.teamB ? esc(m.teamB) : m.isBye ? '（輪空）' : '待定'}</span>
        <span class="match-score">${m.scoreB !== null && m.scoreB !== undefined ? m.scoreB : m.isBye && m.teamB ? '晉' : '-'}</span>
      </div>
      ${
        playable
          ? `<div class="match-foot">
              <button class="btn primary" data-launch-sb="${esc(m.id)}" type="button">▶ 開打</button>
              <button class="btn" data-edit-score="${esc(m.id)}" type="button">✏️ 記分</button>
            </div>`
          : ''
      }
    </div>
  `;
}

function renderTournamentView() {
  const t = getActiveTournament();
  if (!t) return;

  const sport = getSportPreset(t.sportId);
  const playableMatches = t.matches.filter((m) => !m.isBye);
  const doneCount = playableMatches.filter((m) => m.status === 'completed').length;

  $('tNameHeading').textContent = t.name;
  $('tBadges').innerHTML = `
    <span class="badge">${sport.emoji} ${sport.name}</span>
    <span class="badge">${t.format === 'elimination' ? '🏆 單淘汰賽' : '🔄 單循環賽'}</span>
    <span class="badge">${t.teams.length} 隊參賽</span>
    <span class="badge gold">進度：${doneCount} / ${playableMatches.length} 場</span>
  `;

  // Podium
  const podium = getTournamentPodium(t);
  const podiumBox = $('podiumContainer');
  if (podium.champion || podium.thirdPlace) {
    podiumBox.innerHTML = `
      <div class="podium-banner">
        ${
          podium.champion
            ? `<div class="podium-card"><span class="podium-medal">🥇</span><div><div class="podium-rank">冠軍</div><div class="podium-team">${esc(podium.champion)}</div></div></div>`
            : ''
        }
        ${
          podium.runnerUp
            ? `<div class="podium-card silver"><span class="podium-medal">🥈</span><div><div class="podium-rank">亞軍</div><div class="podium-team">${esc(podium.runnerUp)}</div></div></div>`
            : ''
        }
        ${
          podium.thirdPlace
            ? `<div class="podium-card bronze"><span class="podium-medal">🥉</span><div><div class="podium-rank">季軍</div><div class="podium-team">${esc(podium.thirdPlace)}</div></div></div>`
            : ''
        }
      </div>
    `;
  } else {
    podiumBox.innerHTML = '';
  }

  const body = $('tournamentBody');

  if (t.format === 'elimination') {
    const cols = [];
    for (let r = 1; r <= t.totalRounds; r++) {
      const roundMatches = t.matches.filter((m) => m.round === r && !m.isThirdPlace);
      const third = r === t.totalRounds ? t.matches.find((m) => m.isThirdPlace) : null;
      const roundTitle = roundMatches[0]?.roundName || `第 ${r} 輪`;

      cols.push(`
        <div class="bracket-col">
          <div class="round-title">${esc(roundTitle)}</div>
          <div class="round-matches">
            ${roundMatches.map(renderMatchCard).join('')}
            ${third ? renderMatchCard(third) : ''}
          </div>
        </div>
      `);
    }
    body.innerHTML = `<div class="bracket-scroll"><div class="bracket-grid">${cols.join('')}</div></div>`;
  } else {
    // Round-robin: Standings Table + Rounds Grid
    const standings = computeStandings(t);
    const medals = ['🥇', '🥈', '🥉'];
    const standingsHtml = `
      <div class="standings-wrap">
        <table class="standings-table">
          <thead>
            <tr>
              <th>名次</th>
              <th class="team-col">隊伍 / 班級</th>
              <th>已賽</th>
              <th>勝</th>
              <th>和</th>
              <th>負</th>
              <th>得分</th>
              <th>失分</th>
              <th>淨勝</th>
              <th>積分</th>
            </tr>
          </thead>
          <tbody>
            ${standings
              .map(
                (row, i) => `
                <tr>
                  <td>${medals[i] || i + 1}</td>
                  <td class="team-col">${esc(row.team)}</td>
                  <td>${row.played}</td>
                  <td>${row.wins}</td>
                  <td>${row.draws}</td>
                  <td>${row.losses}</td>
                  <td>${row.pf}</td>
                  <td>${row.pa}</td>
                  <td>${row.diff > 0 ? `+${row.diff}` : row.diff}</td>
                  <td style="font-weight:700;color:var(--gold);">${row.points}</td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    const roundBoxes = [];
    for (let r = 1; r <= t.totalRounds; r++) {
      const rm = t.matches.filter((m) => m.round === r);
      roundBoxes.push(`
        <div class="rr-round-box">
          <div class="round-title" style="margin-bottom:2px;">第 ${r} 輪對戰</div>
          ${rm.map(renderMatchCard).join('')}
        </div>
      `);
    }
    body.innerHTML = `${standingsHtml}<div class="rr-rounds-grid">${roundBoxes.join('')}</div>`;
  }

  // Bind match action buttons
  body.querySelectorAll('[data-launch-sb]').forEach((btn) => {
    btn.addEventListener('click', () => launchMatchInScoreboard(t, btn.dataset.launchSb));
  });
  body.querySelectorAll('[data-edit-score]').forEach((btn) => {
    btn.addEventListener('click', () => openScoreModal(t, btn.dataset.editScore));
  });
}

/* ---------- Manual Score Modal ---------- */
function openScoreModal(tournament, matchId, prefillA = null, prefillB = null) {
  const m = tournament.matches.find((x) => x.id === matchId);
  if (!m || !m.teamA || !m.teamB) return;

  state.editingMatchId = matchId;
  $('scoreModalTitle').textContent = `${m.isThirdPlace ? '季軍戰' : `第 ${m.matchNo} 場`} 登記比數`;
  $('smLabelA').textContent = m.teamA;
  $('smLabelB').textContent = m.teamB;
  $('smScoreA').value = prefillA !== null ? prefillA : (m.scoreA ?? 0);
  $('smScoreB').value = prefillB !== null ? prefillB : (m.scoreB ?? 0);

  const tieSelect = $('smTieWinner');
  tieSelect.innerHTML = `
    <option value="${esc(m.teamA)}">${esc(m.teamA)} 勝出</option>
    <option value="${esc(m.teamB)}">${esc(m.teamB)} 勝出</option>
  `;
  if (m.winner) tieSelect.value = m.winner;

  const updateTieVisibility = () => {
    const a = Number($('smScoreA').value);
    const b = Number($('smScoreB').value);
    const isElimTie = tournament.format === 'elimination' && a === b;
    $('smTieBreakBox').style.display = isElimTie ? 'flex' : 'none';
  };
  $('smScoreA').oninput = updateTieVisibility;
  $('smScoreB').oninput = updateTieVisibility;
  updateTieVisibility();

  $('scoreModal').classList.add('open');
}

/* ---------- Scoreboard Logic ---------- */
function launchMatchInScoreboard(tournament, matchId) {
  const m = tournament.matches.find((x) => x.id === matchId);
  if (!m || !m.teamA || !m.teamB) return;

  stopClock();
  const preset = getSportPreset(tournament.sportId);
  state.sb.sportId = preset.id;
  state.sb.linkedTournamentId = tournament.id;
  state.sb.linkedMatchId = m.id;
  state.sb.linkedLabel = `${tournament.name} · ${m.isThirdPlace ? '季軍戰' : `第 ${m.matchNo} 場（${m.roundName}）`}`;
  state.sb.swapped = false;
  state.sb.teamA = m.teamA;
  state.sb.teamB = m.teamB;
  state.sb.scoreA = m.scoreA ?? 0;
  state.sb.scoreB = m.scoreB ?? 0;
  state.sb.setsA = 0;
  state.sb.setsB = 0;
  state.sb.foulsA = 0;
  state.sb.foulsB = 0;
  state.sb.period = 1;
  state.sb.inningHalf = 'top';
  state.sb.outs = 0;
  state.sb.undoStack = [];
  setClockPresetMinutes(preset.defaultMinutes);

  renderScoreboard();
  switchView('scoreboard');
  showToast(`已載入比賽：${m.teamA} VS ${m.teamB}`);
}

function renderScoreboard() {
  const sb = state.sb;
  const preset = getSportPreset(sb.sportId);

  // Linked Banner
  const banner = $('sbLinkBanner');
  if (sb.linkedTournamentId && sb.linkedMatchId) {
    banner.classList.add('visible');
    $('sbLinkText').textContent = `${sb.linkedLabel}：${sb.teamA} VS ${sb.teamB}`;
  } else {
    banner.classList.remove('visible');
  }

  // Sport bar
  $('sbSportBar').innerHTML = SPORTS_PRESETS.map(
    (s) =>
      `<button class="sport-chip${s.id === sb.sportId ? ' active' : ''}" data-sb-sport="${s.id}" type="button">${s.emoji} ${s.name}</button>`
  ).join('');
  $('sbSportBar').querySelectorAll('.sport-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = getSportPreset(btn.dataset.sbSport);
      sb.sportId = p.id;
      setClockPresetMinutes(p.defaultMinutes);
      renderScoreboard();
      showToast(`記分板切換為 ${p.emoji} ${p.name} 模式`);
    });
  });

  // Clock & Period
  renderClockUI();
  const periodWord = sb.sportId === 'basketball' ? '節' : '局';
  $('periodLabel').textContent = `第 ${sb.period} ${periodWord}`;

  // Teeball outs strip
  const outsBar = $('teeballOutsBar');
  outsBar.classList.toggle('visible', preset.hasOuts);
  $('halfInningBtn').textContent = sb.inningHalf === 'top' ? '▲ 上半局' : '▼ 下半局';
  $('outDots').innerHTML = [0, 1, 2]
    .map((i) => `<span class="out-dot${i < sb.outs ? ' lit' : ''}"></span>`)
    .join('');

  // Team names & Scores
  $('sbTeamAName').value = sb.teamA;
  $('sbTeamBName').value = sb.teamB;
  $('sbScoreABig').textContent = sb.scoreA;
  $('sbScoreBBig').textContent = sb.scoreB;

  // Step buttons
  const makeSteps = (side) => {
    const plusBtns = preset.pointSteps
      .map((step) => `<button class="score-step-btn" data-side="${side}" data-delta="${step}" type="button">+${step}</button>`)
      .join('');
    return `<button class="score-step-btn" data-side="${side}" data-delta="-1" type="button">−1</button>${plusBtns}`;
  };
  $('sbStepsA').innerHTML = makeSteps('A');
  $('sbStepsB').innerHTML = makeSteps('B');

  document.querySelectorAll('.score-step-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      adjustScore(btn.dataset.side, Number(btn.dataset.delta));
    });
  });

  // Sub stats (Sets won / Fouls)
  const makeSubStat = (side) => {
    const sets = side === 'A' ? sb.setsA : sb.setsB;
    const fouls = side === 'A' ? sb.foulsA : sb.foulsB;
    if (preset.hasFouls) {
      return `
        <span>犯規：${fouls}</span>
        <button class="sub-mini-btn" data-foul="${side}" data-d="-1" type="button">−</button>
        <button class="sub-mini-btn" data-foul="${side}" data-d="1" type="button">＋</button>
      `;
    }
    if (preset.hasSets) {
      return `
        <span>勝局：${sets}</span>
        <button class="sub-mini-btn" data-set="${side}" data-d="-1" type="button">−</button>
        <button class="sub-mini-btn" data-set="${side}" data-d="1" type="button">＋</button>
      `;
    }
    return `<span>${preset.emoji} ${preset.name}</span>`;
  };
  $('sbSubStatA').innerHTML = makeSubStat('A');
  $('sbSubStatB').innerHTML = makeSubStat('B');

  document.querySelectorAll('[data-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.set === 'A' ? 'setsA' : 'setsB';
      sb[k] = Math.max(0, sb[k] + Number(btn.dataset.d));
      renderScoreboard();
    });
  });
  document.querySelectorAll('[data-foul]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.foul === 'A' ? 'foulsA' : 'foulsB';
      sb[k] = Math.max(0, sb[k] + Number(btn.dataset.d));
      renderScoreboard();
    });
  });
}

function adjustScore(side, delta) {
  const sb = state.sb;
  sb.undoStack.push({ scoreA: sb.scoreA, scoreB: sb.scoreB });
  if (sb.undoStack.length > 40) sb.undoStack.shift();

  if (side === 'A') sb.scoreA = Math.max(0, sb.scoreA + delta);
  else sb.scoreB = Math.max(0, sb.scoreB + delta);

  playScoreTick(delta > 0);
  $('sbScoreABig').textContent = sb.scoreA;
  $('sbScoreBBig').textContent = sb.scoreB;
}

/* ---------- Game Clock ---------- */
function renderClockUI() {
  const sb = state.sb;
  const el = $('clockDisplay');
  el.textContent = formatClock(sb.clockSec);
  el.classList.toggle('urgent', sb.clockMode === 'countdown' && sb.clockSec > 0 && sb.clockSec <= 15);
  $('clockToggleBtn').textContent = sb.clockRunning ? '⏸ 暫停計時' : '▶ 開始計時';
}

function setClockPresetMinutes(mins) {
  stopClock();
  const sb = state.sb;
  if (mins <= 0) {
    sb.clockMode = 'countup';
    sb.clockInitialSec = 0;
    sb.clockSec = 0;
  } else {
    sb.clockMode = 'countdown';
    sb.clockInitialSec = mins * 60;
    sb.clockSec = mins * 60;
  }
  renderClockUI();
}

function startClock() {
  const sb = state.sb;
  if (sb.clockRunning) return;
  if (sb.clockMode === 'countdown' && sb.clockSec <= 0) {
    sb.clockSec = sb.clockInitialSec || 300;
  }
  sb.clockRunning = true;
  renderClockUI();
  sb.clockInterval = setInterval(() => {
    if (sb.clockMode === 'countdown') {
      sb.clockSec = Math.max(0, sb.clockSec - 1);
      renderClockUI();
      if (sb.clockSec === 0) {
        stopClock();
        playBuzzer();
        showToast('🚨 時間到！比賽計時結束');
      }
    } else {
      sb.clockSec += 1;
      renderClockUI();
    }
  }, 1000);
}

function stopClock() {
  const sb = state.sb;
  if (sb.clockInterval) {
    clearInterval(sb.clockInterval);
    sb.clockInterval = null;
  }
  sb.clockRunning = false;
  renderClockUI();
}

/* ---------- Saved Tournaments Modal ---------- */
function renderSavedModal() {
  const list = $('savedList');
  list.innerHTML = state.tournaments
    .map((t) => {
      const sp = getSportPreset(t.sportId);
      const isActive = t.id === state.activeTournamentId;
      return `
        <div class="saved-row${isActive ? ' active' : ''}">
          <div style="flex:1;min-width:0;cursor:pointer;" data-pick-t="${esc(t.id)}">
            <div style="font-weight:700;">${sp.emoji} ${esc(t.name)}</div>
            <div style="font-size:12px;color:var(--muted);">${t.format === 'elimination' ? '單淘汰' : '單循環'} · ${t.teams.length} 隊</div>
          </div>
          <button class="btn primary" data-pick-t="${esc(t.id)}" type="button" style="padding:5px 10px;font-size:12px;">開啟</button>
          ${
            state.tournaments.length > 1
              ? `<button class="btn danger" data-del-t="${esc(t.id)}" type="button" style="padding:5px 8px;font-size:12px;">🗑</button>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('[data-pick-t]').forEach((el) => {
    el.addEventListener('click', () => {
      state.activeTournamentId = el.dataset.pickT;
      saveStorage();
      $('savedModal').classList.remove('open');
      renderTournamentView();
      switchView('tournament');
    });
  });

  list.querySelectorAll('[data-del-t]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delT;
      state.tournaments = state.tournaments.filter((t) => t.id !== id);
      if (state.activeTournamentId === id) {
        state.activeTournamentId = state.tournaments[0]?.id || null;
      }
      saveStorage();
      renderSavedModal();
      renderTournamentView();
      showToast('已刪除該賽事');
    });
  });
}

/* ---------- Wake Lock ---------- */
async function toggleWakeLock() {
  const btn = $('wakeLockBtn');
  if (!('wakeLock' in navigator)) {
    showToast('此瀏覽器不支援螢幕防休眠');
    return;
  }
  if (state.wakeLockOn) {
    state.wakeLockOn = false;
    await state.wakeLock?.release().catch(() => {});
    state.wakeLock = null;
    btn.classList.remove('active-toggle');
    btn.textContent = '☀️ 防休眠';
    showToast('已關閉螢幕恆亮');
  } else {
    try {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLockOn = true;
      btn.classList.add('active-toggle');
      btn.textContent = '☀️ 恆亮中';
      showToast('已開啟螢幕恆亮，操場記分不怕黑屏 ✓');
    } catch {
      showToast('無法開啟防休眠');
    }
  }
}

/* ---------- Bind All Controls ---------- */
function bindEvents() {
  // Primary tabs
  document.querySelectorAll('.main-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  $('quickScoreboardBtn').addEventListener('click', () => switchView('scoreboard'));
  $('wakeLockBtn').addEventListener('click', toggleWakeLock);
  $('printPosterBtn').addEventListener('click', () => {
    switchView('tournament');
    setTimeout(() => window.print(), 120);
  });

  // New Tournament Modal
  const newModal = $('newTourModal');
  $('newTournamentBtn').addEventListener('click', () => {
    if (!$('ntTeams').value.trim()) {
      $('ntTeams').value = '五年一班\n五年二班\n五年三班\n五年四班\n五年五班\n五年六班';
    }
    newModal.classList.add('open');
  });
  $('closeNewTourBtn').addEventListener('click', () => newModal.classList.remove('open'));
  newModal.addEventListener('click', (e) => {
    if (e.target === newModal) newModal.classList.remove('open');
  });

  $('ntFormat').addEventListener('change', () => {
    $('ntThirdWrap').style.display = $('ntFormat').value === 'elimination' ? 'inline-flex' : 'none';
  });

  document.querySelectorAll('[data-team-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const n = Number(btn.dataset.teamPreset);
      const nums = ['一', '二', '三', '四', '五', '六', '七', '八'];
      const grade = n === 4 ? '四' : n === 6 ? '五' : '六';
      $('ntTeams').value = Array.from({ length: n }, (_, i) => `${grade}年${nums[i]}班`).join('\n');
    });
  });

  $('newTourForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('ntName').value.trim();
    const sportId = $('ntSport').value;
    const format = $('ntFormat').value;
    const teams = $('ntTeams')
      .value.split(/[\n,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (teams.length < 3 || teams.length > 16) {
      showToast('請輸入 3 到 16 支參賽隊伍');
      return;
    }
    const uniqueTeams = [...new Set(teams)];
    if (uniqueTeams.length !== teams.length) {
      showToast('隊伍名稱有重複，請確認每班名稱不同');
      return;
    }

    const tournament =
      format === 'elimination'
        ? createEliminationTournament({
            name,
            sportId,
            teams: uniqueTeams,
            includeThirdPlace: $('ntThirdPlace').checked,
            shuffle: $('ntShuffle').checked,
          })
        : createRoundRobinTournament({
            name,
            sportId,
            teams: uniqueTeams,
            shuffle: $('ntShuffle').checked,
          });

    state.tournaments.unshift(tournament);
    state.activeTournamentId = tournament.id;
    saveStorage();
    newModal.classList.remove('open');
    $('ntName').value = '';
    renderTournamentView();
    showToast(`🏆 已產生「${tournament.name}」賽程！`);
  });

  // Score Modal
  const scoreModal = $('scoreModal');
  $('closeScoreModalBtn').addEventListener('click', () => scoreModal.classList.remove('open'));
  scoreModal.addEventListener('click', (e) => {
    if (e.target === scoreModal) scoreModal.classList.remove('open');
  });

  $('scoreModalForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = getActiveTournament();
    if (!t || !state.editingMatchId) return;
    const a = Number($('smScoreA').value);
    const b = Number($('smScoreB').value);
    const tieWinner = $('smTieWinner').value;

    const ok = recordMatchScore(t, state.editingMatchId, a, b, tieWinner);
    if (!ok) {
      showToast('比數無效，請重新確認');
      return;
    }
    saveStorage();
    scoreModal.classList.remove('open');
    renderTournamentView();
    showToast('✅ 已更新比賽比數並自動推進賽程！');
  });

  $('smResetMatchBtn').addEventListener('click', () => {
    const t = getActiveTournament();
    if (!t || !state.editingMatchId) return;
    resetMatchScore(t, state.editingMatchId);
    saveStorage();
    scoreModal.classList.remove('open');
    renderTournamentView();
    showToast('已清除本場比賽結果');
  });

  // Saved Tournaments Modal
  const savedModal = $('savedModal');
  $('openSavedBtn').addEventListener('click', () => {
    renderSavedModal();
    savedModal.classList.add('open');
  });
  $('closeSavedBtn').addEventListener('click', () => savedModal.classList.remove('open'));
  savedModal.addEventListener('click', (e) => {
    if (e.target === savedModal) savedModal.classList.remove('open');
  });

  $('exportAllJsonBtn').addEventListener('click', () => {
    const json = JSON.stringify({ app: '班際賽程＆大記分板', tournaments: state.tournaments }, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `班際賽程備份-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出全部賽事備份檔 ✓');
  });

  $('importAllJsonInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (Array.isArray(parsed.tournaments) && parsed.tournaments.length) {
        state.tournaments = [...parsed.tournaments, ...state.tournaments];
        state.activeTournamentId = parsed.tournaments[0].id;
        saveStorage();
        renderSavedModal();
        renderTournamentView();
        showToast(`已匯入 ${parsed.tournaments.length} 個賽事 ✓`);
      }
    } catch {
      showToast('備份檔格式不正確');
    }
    e.target.value = '';
  });

  // Scoreboard controls
  $('sbScoreABig').addEventListener('click', () => adjustScore('A', 1));
  $('sbScoreBBig').addEventListener('click', () => adjustScore('B', 1));
  $('sbTeamAName').addEventListener('input', (e) => {
    state.sb.teamA = e.target.value;
  });
  $('sbTeamBName').addEventListener('input', (e) => {
    state.sb.teamB = e.target.value;
  });

  $('periodDecBtn').addEventListener('click', () => {
    state.sb.period = Math.max(1, state.sb.period - 1);
    renderScoreboard();
  });
  $('periodIncBtn').addEventListener('click', () => {
    state.sb.period += 1;
    renderScoreboard();
  });

  // Teeball outs
  $('halfInningBtn').addEventListener('click', () => {
    if (state.sb.inningHalf === 'top') {
      state.sb.inningHalf = 'bottom';
    } else {
      state.sb.inningHalf = 'top';
      state.sb.period += 1;
    }
    state.sb.outs = 0;
    renderScoreboard();
  });

  $('addOutBtn').addEventListener('click', () => {
    state.sb.outs += 1;
    if (state.sb.outs >= 3) {
      playShortWhistle();
      showToast('三出局！換邊攻守 ⚾');
      state.sb.outs = 0;
      if (state.sb.inningHalf === 'top') {
        state.sb.inningHalf = 'bottom';
      } else {
        state.sb.inningHalf = 'top';
        state.sb.period += 1;
      }
    } else {
      playScoreTick(true);
    }
    renderScoreboard();
  });

  $('resetOutBtn').addEventListener('click', () => {
    state.sb.outs = 0;
    renderScoreboard();
  });

  // Clock buttons
  $('clockToggleBtn').addEventListener('click', () => {
    if (state.sb.clockRunning) stopClock();
    else startClock();
  });
  $('clockResetBtn').addEventListener('click', () => {
    stopClock();
    state.sb.clockSec = state.sb.clockInitialSec;
    renderClockUI();
  });
  document.querySelectorAll('[data-preset-min]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = Number(btn.dataset.presetMin);
      setClockPresetMinutes(m);
      showToast(m > 0 ? `計時設為 ${m} 分鐘倒數` : '切換為正計時模式');
    });
  });

  // Whistles & utilities
  $('whistleShortBtn').addEventListener('click', playShortWhistle);
  $('whistleLongBtn').addEventListener('click', playLongWhistle);
  $('whistleTripleBtn').addEventListener('click', playTripleWhistle);
  $('buzzerBtn').addEventListener('click', playBuzzer);

  $('sbSwapBtn').addEventListener('click', () => {
    const sb = state.sb;
    [sb.teamA, sb.teamB] = [sb.teamB, sb.teamA];
    [sb.scoreA, sb.scoreB] = [sb.scoreB, sb.scoreA];
    [sb.setsA, sb.setsB] = [sb.setsB, sb.setsA];
    [sb.foulsA, sb.foulsB] = [sb.foulsB, sb.foulsA];
    sb.swapped = !sb.swapped;
    renderScoreboard();
    showToast('⇄ 已左右換邊');
  });

  $('sbUndoBtn').addEventListener('click', () => {
    const prev = state.sb.undoStack.pop();
    if (!prev) {
      showToast('沒有可撤銷的記分紀錄');
      return;
    }
    state.sb.scoreA = prev.scoreA;
    state.sb.scoreB = prev.scoreB;
    renderScoreboard();
    showToast('↩ 已撤銷上一步記分');
  });

  $('sbResetScoresBtn').addEventListener('click', () => {
    state.sb.undoStack.push({ scoreA: state.sb.scoreA, scoreB: state.sb.scoreB });
    state.sb.scoreA = 0;
    state.sb.scoreB = 0;
    state.sb.setsA = 0;
    state.sb.setsB = 0;
    state.sb.foulsA = 0;
    state.sb.foulsB = 0;
    state.sb.outs = 0;
    renderScoreboard();
    showToast('分數已歸零');
  });

  $('sbFullBtn').addEventListener('click', () => {
    const on = document.body.classList.toggle('sb-fullscreen');
    $('sbFullBtn').textContent = on ? '✕ 退出放大' : '🖥️ 放大螢幕';
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  });

  // Write Scoreboard Result Back to Tournament
  $('sbUnlinkBtn').addEventListener('click', () => {
    state.sb.linkedTournamentId = null;
    state.sb.linkedMatchId = null;
    state.sb.swapped = false;
    renderScoreboard();
    showToast('已切換為獨立記分板模式');
  });

  $('sbFinishSaveBtn').addEventListener('click', () => {
    const sb = state.sb;
    const t = state.tournaments.find((x) => x.id === sb.linkedTournamentId);
    if (!t || !sb.linkedMatchId) return;

    stopClock();
    // 依 swapped 還原回原本賽程表的 A / B 隊對應分數！
    const finalA = sb.swapped ? sb.scoreB : sb.scoreA;
    const finalB = sb.swapped ? sb.scoreA : sb.scoreB;

    if (t.format === 'elimination' && finalA === finalB) {
      state.activeTournamentId = t.id;
      switchView('tournament');
      openScoreModal(t, sb.linkedMatchId, finalA, finalB);
      showToast('淘汰賽同分！請選擇驟死賽勝隊');
      return;
    }

    recordMatchScore(t, sb.linkedMatchId, finalA, finalB);
    saveStorage();
    playTripleWhistle();

    state.activeTournamentId = t.id;
    sb.linkedTournamentId = null;
    sb.linkedMatchId = null;
    sb.swapped = false;
    renderScoreboard();
    renderTournamentView();
    switchView('tournament');
    showToast('🏆 比數已回寫賽程並自動更新晉級！');
  });

  // PWA Install Prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('pwaInstallBtn').style.display = 'inline-flex';
  });
  $('pwaInstallBtn').addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    $('pwaInstallBtn').style.display = 'none';
  });
}

function registerSW() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

function init() {
  loadStorage();
  bindEvents();
  registerSW();
  renderTournamentView();
  renderScoreboard();
}

init();

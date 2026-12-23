/**
 * 國小班際賽程引擎：
 * - 單淘汰賽（3~16 隊，自動輪空 BYE、支援季軍戰、即時晉級重算與頒獎台）
 * - 單循環賽（圓桌法自動分輪、即時計算勝和負／淨勝分／總積分排名）
 */

export const SPORTS_PRESETS = [
  {
    id: 'dodgeball',
    name: '躲避球',
    emoji: '🔴',
    defaultMinutes: 5,
    pointSteps: [1],
    hasSets: true,
    hasOuts: false,
    hasFouls: false,
    scoreLabel: '場上人數 / 得分',
  },
  {
    id: 'basketball',
    name: '籃球',
    emoji: '🏀',
    defaultMinutes: 8,
    pointSteps: [1, 2, 3],
    hasSets: true,
    hasOuts: false,
    hasFouls: true,
    scoreLabel: '分數',
  },
  {
    id: 'volleyball',
    name: '排球 / 羽球',
    emoji: '🏐',
    defaultMinutes: 0,
    pointSteps: [1],
    hasSets: true,
    hasOuts: false,
    hasFouls: false,
    scoreLabel: '得分',
  },
  {
    id: 'teeball',
    name: '樂樂棒球',
    emoji: '⚾',
    defaultMinutes: 0,
    pointSteps: [1],
    hasSets: false,
    hasOuts: true,
    hasFouls: false,
    scoreLabel: '得分',
  },
];

export function getSportPreset(id) {
  return SPORTS_PRESETS.find((s) => s.id === id) || SPORTS_PRESETS[0];
}

export function shuffleArray(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function nextPowerOf2(n) {
  let p = 2;
  while (p < n) p *= 2;
  return p;
}

function getRoundName(roundIndex, totalRounds) {
  const remaining = totalRounds - roundIndex;
  if (remaining === 1) return '冠軍決賽';
  if (remaining === 2) return '四強準決賽';
  if (remaining === 3) return '八強賽';
  if (remaining === 4) return '十六強賽';
  return `第 ${roundIndex + 1} 輪`;
}

/**
 * 產生標準種子的輪空分佈順序，確保不會出現輪空對輪空
 */
function buildSeedOrder(size) {
  let seeds = [1, 2];
  while (seeds.length < size) {
    const nextSize = seeds.length * 2;
    const expanded = [];
    for (const s of seeds) {
      expanded.push(s);
      expanded.push(nextSize + 1 - s);
    }
    seeds = expanded;
  }
  return seeds;
}

/**
 * 建立單淘汰賽程物件
 */
export function createEliminationTournament({
  name,
  sportId = 'dodgeball',
  teams,
  includeThirdPlace = true,
  shuffle = false,
}) {
  const cleanTeams = teams.map((t) => t.trim()).filter(Boolean);
  const ordered = shuffle ? shuffleArray(cleanTeams) : cleanTeams;
  const bracketSize = nextPowerOf2(Math.max(2, ordered.length));
  const totalRounds = Math.log2(bracketSize);
  const seedOrder = buildSeedOrder(bracketSize);

  const slots = seedOrder.map((seedNum) => ordered[seedNum - 1] || null); // null = BYE

  const matches = [];
  let matchNo = 1;

  for (let r = 0; r < totalRounds; r++) {
    const count = bracketSize / Math.pow(2, r + 1);
    for (let i = 0; i < count; i++) {
      const id = `R${r + 1}-M${i + 1}`;
      const isR1 = r === 0;
      const teamA = isR1 ? slots[i * 2] : null;
      const teamB = isR1 ? slots[i * 2 + 1] : null;
      const nextRound = r + 1 < totalRounds ? r + 2 : null;
      const nextMatchId = nextRound ? `R${nextRound}-M${Math.floor(i / 2) + 1}` : null;
      const nextSlot = i % 2 === 0 ? 'teamA' : 'teamB';

      matches.push({
        id,
        matchNo: matchNo++,
        round: r + 1,
        roundName: getRoundName(r, totalRounds),
        indexInRound: i,
        isThirdPlace: false,
        teamA,
        teamB,
        scoreA: null,
        scoreB: null,
        winner: null,
        loser: null,
        isBye: isR1 && ((teamA && !teamB) || (!teamA && teamB)),
        status: 'pending', // pending | completed | bye
        nextMatchId,
        nextSlot,
      });
    }
  }

  // Optional 季軍戰 (3rd Place Match) when >= 4 teams
  if (includeThirdPlace && totalRounds >= 2 && ordered.length >= 4) {
    matches.push({
      id: 'THIRD-PLACE',
      matchNo: matchNo++,
      round: totalRounds,
      roundName: '季軍戰',
      indexInRound: 1,
      isThirdPlace: true,
      teamA: null,
      teamB: null,
      scoreA: null,
      scoreB: null,
      winner: null,
      loser: null,
      isBye: false,
      status: 'pending',
      nextMatchId: null,
      nextSlot: null,
    });
  }

  const tournament = {
    id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || '班際體育競賽',
    sportId,
    format: 'elimination',
    teams: ordered,
    totalRounds,
    includeThirdPlace: includeThirdPlace && ordered.length >= 4,
    matches,
    createdAt: new Date().toISOString(),
  };

  propagateElimination(tournament);
  return tournament;
}

/**
 * 重新推算單淘汰賽所有輪空與晉級（支援老師修改先前比數後自動重算！）
 */
export function propagateElimination(tournament) {
  if (tournament.format !== 'elimination') return;
  const byId = new Map(tournament.matches.map((m) => [m.id, m]));

  // Reset derived slots for round >= 2 and 3rd place
  for (const m of tournament.matches) {
    if (m.round >= 2 || m.isThirdPlace) {
      m.teamA = null;
      m.teamB = null;
    }
  }

  // Process round by round
  for (let r = 1; r <= tournament.totalRounds; r++) {
    const roundMatches = tournament.matches.filter((m) => m.round === r && !m.isThirdPlace);
    for (const m of roundMatches) {
      if (m.isBye) {
        m.winner = m.teamA || m.teamB;
        m.loser = null;
        m.status = 'bye';
      } else if (m.teamA && m.teamB && m.status === 'completed') {
        // Ensure winner/loser still matches current teamA/teamB
        if (m.winner !== m.teamA && m.winner !== m.teamB) {
          m.status = 'pending';
          m.winner = null;
          m.loser = null;
          m.scoreA = null;
          m.scoreB = null;
        }
      } else if (!m.teamA || !m.teamB) {
        m.status = 'pending';
        m.winner = null;
        m.loser = null;
        m.scoreA = null;
        m.scoreB = null;
      }

      // Advance winner
      if (m.winner && m.nextMatchId) {
        const nextM = byId.get(m.nextMatchId);
        if (nextM) {
          nextM[m.nextSlot] = m.winner;
        }
      }

      // Send semifinal losers to 3rd-place match
      if (
        tournament.includeThirdPlace &&
        r === tournament.totalRounds - 1 &&
        m.loser
      ) {
        const third = byId.get('THIRD-PLACE');
        if (third) {
          third[m.indexInRound === 0 ? 'teamA' : 'teamB'] = m.loser;
        }
      }
    }
  }

  // Validate 3rd place match
  const third = byId.get('THIRD-PLACE');
  if (third && (!third.teamA || !third.teamB)) {
    third.status = 'pending';
    third.winner = null;
    third.loser = null;
    third.scoreA = null;
    third.scoreB = null;
  }
}

/**
 * 建立單循環賽程（圓桌排程演算法，確保每輪每隊最多打 1 場）
 */
export function createRoundRobinTournament({
  name,
  sportId = 'dodgeball',
  teams,
  shuffle = false,
}) {
  const cleanTeams = teams.map((t) => t.trim()).filter(Boolean);
  const ordered = shuffle ? shuffleArray(cleanTeams) : cleanTeams;
  const list = [...ordered];
  if (list.length % 2 === 1) list.push(null); // null = 本輪輪空

  const n = list.length;
  const totalRounds = n - 1;
  const matches = [];
  let matchNo = 1;

  for (let r = 0; r < totalRounds; r++) {
    for (let i = 0; i < n / 2; i++) {
      const a = list[i];
      const b = list[n - 1 - i];
      if (a && b) {
        matches.push({
          id: `RR-R${r + 1}-M${i + 1}`,
          matchNo: matchNo++,
          round: r + 1,
          roundName: `第 ${r + 1} 輪`,
          indexInRound: i,
          isThirdPlace: false,
          teamA: r % 2 === 0 ? a : b,
          teamB: r % 2 === 0 ? b : a,
          scoreA: null,
          scoreB: null,
          winner: null,
          loser: null,
          isBye: false,
          status: 'pending',
        });
      }
    }
    // Rotate keeping index 0 fixed
    const last = list.pop();
    list.splice(1, 0, last);
  }

  return {
    id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || '班際循環賽',
    sportId,
    format: 'round-robin',
    teams: ordered,
    totalRounds,
    includeThirdPlace: false,
    matches,
    createdAt: new Date().toISOString(),
  };
}

/**
 * 記錄單場比數並更新晉級／積分
 */
export function recordMatchScore(tournament, matchId, scoreA, scoreB, explicitWinner = null) {
  const match = tournament.matches.find((m) => m.id === matchId);
  if (!match || !match.teamA || !match.teamB) return false;

  const a = Number(scoreA);
  const b = Number(scoreB);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < 0) return false;

  match.scoreA = a;
  match.scoreB = b;

  if (a > b) {
    match.winner = match.teamA;
    match.loser = match.teamB;
  } else if (b > a) {
    match.winner = match.teamB;
    match.loser = match.teamA;
  } else if (tournament.format === 'elimination') {
    // 淘汰賽同分須指定勝隊（例如驟死賽／PK）
    if (explicitWinner === match.teamA || explicitWinner === match.teamB) {
      match.winner = explicitWinner;
      match.loser = explicitWinner === match.teamA ? match.teamB : match.teamA;
    } else {
      return false;
    }
  } else {
    match.winner = null; // 循環賽允許和局
    match.loser = null;
  }

  match.status = 'completed';
  if (tournament.format === 'elimination') {
    propagateElimination(tournament);
  }
  return true;
}

/**
 * 清除單場比賽結果
 */
export function resetMatchScore(tournament, matchId) {
  const match = tournament.matches.find((m) => m.id === matchId);
  if (!match || match.isBye) return;
  match.scoreA = null;
  match.scoreB = null;
  match.winner = null;
  match.loser = null;
  match.status = 'pending';
  if (tournament.format === 'elimination') {
    propagateElimination(tournament);
  }
}

/**
 * 計算循環賽即時積分排名表（勝 3 分、和 1 分、負 0 分）
 */
export function computeStandings(tournament) {
  const map = new Map();
  for (const team of tournament.teams) {
    map.set(team, {
      team,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      pf: 0,
      pa: 0,
      diff: 0,
      points: 0,
    });
  }

  for (const m of tournament.matches) {
    if (m.status !== 'completed' || !m.teamA || !m.teamB) continue;
    const rowA = map.get(m.teamA);
    const rowB = map.get(m.teamB);
    if (!rowA || !rowB) continue;

    rowA.played += 1;
    rowB.played += 1;
    rowA.pf += m.scoreA;
    rowA.pa += m.scoreB;
    rowB.pf += m.scoreB;
    rowB.pa += m.scoreA;

    if (m.scoreA > m.scoreB) {
      rowA.wins += 1;
      rowA.points += 3;
      rowB.losses += 1;
    } else if (m.scoreB > m.scoreA) {
      rowB.wins += 1;
      rowB.points += 3;
      rowA.losses += 1;
    } else {
      rowA.draws += 1;
      rowB.draws += 1;
      rowA.points += 1;
      rowB.points += 1;
    }
  }

  const rows = [...map.values()].map((r) => ({ ...r, diff: r.pf - r.pa }));
  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.diff !== a.diff) return b.diff - a.diff;
    if (b.pf !== a.pf) return b.pf - a.pf;
    return a.team.localeCompare(b.team, 'zh-Hant');
  });
  return rows;
}

/**
 * 取得淘汰賽或循環賽的冠亞季軍頒獎台
 */
export function getTournamentPodium(tournament) {
  if (tournament.format === 'elimination') {
    const finalMatch = tournament.matches.find(
      (m) => m.round === tournament.totalRounds && !m.isThirdPlace
    );
    const thirdMatch = tournament.matches.find((m) => m.isThirdPlace);
    return {
      champion: finalMatch?.status === 'completed' ? finalMatch.winner : null,
      runnerUp: finalMatch?.status === 'completed' ? finalMatch.loser : null,
      thirdPlace: thirdMatch?.status === 'completed' ? thirdMatch.winner : null,
    };
  }

  const allDone = tournament.matches.length > 0 && tournament.matches.every((m) => m.status === 'completed');
  if (!allDone) return { champion: null, runnerUp: null, thirdPlace: null };
  const standings = computeStandings(tournament);
  return {
    champion: standings[0]?.team || null,
    runnerUp: standings[1]?.team || null,
    thirdPlace: standings[2]?.team || null,
  };
}

/**
 * 內建 1 場國小五年級躲避球示範賽事（開箱就能看到漂亮賽程樹與點開記分板）
 */
export function createDemoTournament() {
  const t = createEliminationTournament({
    name: '五年級班際躲避球賽（示範）',
    sportId: 'dodgeball',
    teams: ['五年一班', '五年二班', '五年三班', '五年四班', '五年五班', '五年六班'],
    includeThirdPlace: true,
    shuffle: false,
  });
  // Pre-fill first two completed opening matches so teacher sees live advancement immediately
  const r1Playable = t.matches.filter((m) => m.round === 1 && !m.isBye);
  if (r1Playable[0]) recordMatchScore(t, r1Playable[0].id, 8, 5);
  if (r1Playable[1]) recordMatchScore(t, r1Playable[1].id, 6, 9);
  return t;
}

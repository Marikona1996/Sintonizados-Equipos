// Sintonizados · MODO EQUIPOS — motor del juego para MUCHOS equipos (hasta 10, pensado para ~50 personas).
// Vive en la PANTALLA PRINCIPAL (tele); habla con los celulares por sala.js.
//
// Cómo es una ronda:
//   1. Un equipo es el PSÍQUICO (todos sus integrantes ven el objetivo y deciden juntos la pista).
//   2. Los demás equipos adivinan AL MISMO TIEMPO: cada equipo tiene un REPRESENTANTE (rota cada ronda)
//      que mueve su flecha en secreto y la FIJA. Al fijarla aparece en la pantalla y aparta ese lugar:
//      nadie más puede fijar a menos de SEPARACION grados. El que fija primero gana el espacio.
//   3. Al fijar todos (o acabarse el tiempo) se destapa: 4 / 3 / 2 puntos según la cuña.
//      El equipo psíquico gana PSI_POR_EQUIPO puntos por cada equipo que sumó (máximo 5 equipos → 5).
//
//   MotorSintonizados.crear({ sala, joinUrl, alHost(msg), enviarA(conn, msg), difundir(msg) })
//     -> { host(msg), celular(conn, msg), revisarSenal() }
window.MotorSintonizados = (() => {
  const log = (...p) => console.log('[Sintonizados]', ...p);

  // ---------- mazos (public/mazos.js) ----------
  const validSide = x => x && typeof x.izquierda === 'string' && typeof x.derecha === 'string' && x.izquierda && x.derecha;
  function parseDeck(list) {
    list = Array.isArray(list) ? list : [];
    return list.filter(c => c && validSide(c.lado1) && validSide(c.lado2)).map(c => ({ lado1: c.lado1, lado2: c.lado2 }));
  }
  const listDecks = () => (window.MAZOS || []).map(m => ({ id: m.id, nombre: m.nombre, descripcion: m.descripcion, tarjetas: parseDeck(m.tarjetas).length }));
  function loadDeck(id) {
    const m = (window.MAZOS || []).find(d => d.id === id);
    const cards = m ? parseDeck(m.tarjetas) : [];
    return cards.length ? cards : [{ lado1: { izquierda: 'Frío', derecha: 'Caliente' }, lado2: { izquierda: 'Feo', derecha: 'Hermoso' } }];
  }
  function azar() { return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32; }  // [0,1)
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(azar() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  const uid = () => Math.random().toString(36).slice(2, 10);

  // ---------- reglas ----------
  // Dial de 0° (extremo izquierdo) a 180° (extremo derecho). Objetivo: 5 cuñas de WEDGE grados (2-3-4-3-2).
  const WEDGE = 7;
  // Distancia mínima entre dos flechas fijadas. Igual a una cuña: en la zona que da puntos (35°)
  // caben como máximo 5 flechas, así que el psíquico puede sumar como máximo 5 × PSI_POR_EQUIPO.
  const SEPARACION = WEDGE;
  const PSI_POR_EQUIPO = 1;
  const GUESS_SECONDS = 60;
  const MAX_EQUIPOS = 10;
  const LLAVES = 'ABCDEFGHIJ'.split('');
  const NOMBRES_EQUIPO = LLAVES.map((k, i) => 'Equipo ' + (i + 1));
  // Puntos: el borde exterior (17.5°) ya no cuenta, para que no quepan 6 flechas exactas en la zona.
  function scoreFor(needle, target) {
    const d = Math.abs(needle - target);
    if (d <= WEDGE / 2) return 4;
    if (d <= WEDGE * 1.5) return 3;
    if (d < WEDGE * 2.5) return 2;
    return 0;
  }
  const MARGEN = WEDGE / 2;
  const MIN_TARGET = MARGEN, MAX_TARGET = 180 - MARGEN;
  const NOMBRES_BOT = ['Lupita', 'Memo', 'Chuy', 'Paty', 'Toño', 'Rocío', 'Beto', 'Mayra', 'Nacho', 'Gaby', 'Pepe', 'Sofi', 'Lalo', 'Vero', 'Quique', 'Fer', 'Chela', 'Rafa', 'Lucy', 'Poncho', 'Tere', 'Güero', 'Nena', 'Pancho', 'Lola', 'Kike', 'Male', 'Chava', 'Coco', 'Tavo'];
  const pausa = (min = 1000, max = 4000) => min + Math.random() * (max - min);
  const ESPERA_SIN_SENAL = 30000;   // equipo psíquico sin nadie con señal: se espera y luego pasa el siguiente equipo
  const SIN_SENAL_MS = 20000;
  const SALA_VENCE = 12 * 60 * 60 * 1000;
  const GUARDADO = 'sin_tele_equipos';

  function crear(opc) {
    const room = { code: opc.sala, finTimer: null, guessTimer: null, revealTimer: null, botTimer: null, botKey: null, botAt: null, botLocks: [], lastSavedPhase: null };
    let state = null;

    const hostClient = { role: 'host', playerId: null, send: msg => opc.alHost(msg) };
    const conns = new Map();
    const clients = () => [hostClient, ...conns.values()];

    // ---------- estado ----------
    function freshState(keep) {
      const teams = {};
      LLAVES.forEach((k, i) => { teams[k] = { name: (keep && state.teams[k] && state.teams[k].name) || NOMBRES_EQUIPO[i], score: 0 }; });
      return {
        phase: 'lobby',           // lobby | psychic | guessing | reveal | finished
        settings: {
          numTeams: (keep && state.settings.numTeams) || 7,
          vueltas: (keep && state.settings.vueltas) || 2,
          modo: (keep && state.settings.modo) || 'vueltas',   // vueltas | tiempo
          minutos: (keep && state.settings.minutos) || 20,
          deck: (keep && state.settings.deck) || (listDecks()[0] || {}).id || '',
        },
        teams, players: keep ? state.players : {},
        order: [], roundIdx: 0, finJuego: null, round: 0, psyTeam: null,
        card: null, side: null, target: null, clue: '', deadline: null,
        guessTeams: [], reps: {}, guesses: {}, aims: {}, rechazo: {},
        result: null, history: [],
        deck: keep ? state.deck : [], deckId: keep ? state.deckId : null,
      };
    }

    // ---------- guardar / recuperar ----------
    let saveTimer = null;
    function saveNow() {
      clearTimeout(saveTimer); saveTimer = null;
      try { localStorage.setItem(GUARDADO, JSON.stringify({ code: room.code, touched: Date.now(), state })); } catch (e) {}
    }
    function saveState() {
      if (state.phase !== room.lastSavedPhase) {
        room.lastSavedPhase = state.phase;
        log('fase ->', state.phase, '| ronda', state.round, '| psíquico', state.psyTeam);
        return saveNow();
      }
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveNow, 250);
    }
    try {
      const g = JSON.parse(localStorage.getItem(GUARDADO));
      if (g && g.code === room.code && g.state && g.state.settings && g.state.settings.numTeams && Date.now() - g.touched < SALA_VENCE) {
        state = g.state;
        for (const p of Object.values(state.players || {})) p.connected = !!p.bot;
        room.lastSavedPhase = state.phase;
        log('partida recuperada');
      }
    } catch (e) {}
    if (!state) state = freshState(false);

    const llavesActivas = () => LLAVES.slice(0, state.settings.numTeams);
    const teamPlayers = (t, onlyConnected = true) =>
      Object.values(state.players).filter(p => p.team === t && (!onlyConnected || p.connected)).sort((a, b) => a.joinedAt - b.joinedAt);
    const equiposConGente = () => llavesActivas().filter(k => teamPlayers(k, false).length);
    const humanosConectados = t => Object.values(state.players).filter(p => p.team === t && !p.bot && p.connected);

    function drawCard() {
      if (state.deckId !== state.settings.deck || !state.deck.length) { state.deck = shuffle(loadDeck(state.settings.deck)); state.deckId = state.settings.deck; }
      state.card = state.deck.pop();
      state.side = null;
      state.target = null;
    }
    function nuevoTarget() {
      const ultimos = state.history.slice(-3).map(h => h.target).filter(t => typeof t === 'number');
      let t = 0;
      for (let i = 0; i < 25; i++) {
        t = Math.round((MIN_TARGET + azar() * (MAX_TARGET - MIN_TARGET)) * 10) / 10;
        if (!ultimos.some(u => Math.abs(u - t) < 12)) break;
      }
      return t;
    }
    function chooseSide(side) { state.side = side; state.target = nuevoTarget(); }
    const activeSide = () => (state.card && state.side ? state.card[state.side] : null);

    // ---------- representantes: rotan en orden de llegada; se prefiere a alguien con señal ----------
    function pickRep(t) {
      const all = teamPlayers(t, false);
      if (!all.length) return null;
      let pendientes = all.filter(p => !p.yaRep);
      if (!pendientes.length) { for (const p of all) p.yaRep = false; pendientes = all; }
      const elegido = pendientes.find(p => p.connected) || all.find(p => p.connected) || pendientes[0];
      elegido.yaRep = true;
      return elegido.id;
    }
    // Si el representante se quedó sin señal (o lo sacaron) a media ronda, pasa a otro de su equipo con señal
    function repDe(t) {
      const id = state.reps[t], p = state.players[id];
      if (p && p.team === t && p.connected) return id;
      const otro = teamPlayers(t).find(x => !x.bot) || teamPlayers(t)[0];
      if (otro && otro.id !== id) { state.reps[t] = otro.id; return otro.id; }
      return p && p.team === t ? id : null;
    }

    // ---------- lugares ----------
    const fijadas = (sin) => state.guessTeams.filter(k => k !== sin && state.guesses[k] && state.guesses[k].locked).map(k => state.guesses[k].angle);
    const libre = (a, sin) => a >= 0 && a <= 180 && fijadas(sin).every(x => Math.abs(x - a) >= SEPARACION);
    function lugarLibreCerca(a, sin) {
      a = Math.max(0, Math.min(180, Math.round(a * 10) / 10));
      if (libre(a, sin)) return a;
      for (let d = 0.5; d <= 180; d += 0.5) {
        const opciones = Math.random() < 0.5 ? [a - d, a + d] : [a + d, a - d];
        for (const x of opciones) { const r = Math.round(x * 10) / 10; if (libre(r, sin)) return r; }
      }
      return a;
    }

    // ---------- rondas ----------
    function clearTimers() {
      if (room.guessTimer) { clearTimeout(room.guessTimer); room.guessTimer = null; }
      if (room.revealTimer) { clearTimeout(room.revealTimer); room.revealTimer = null; }
      room.botLocks.forEach(clearTimeout); room.botLocks = [];
    }
    function resetRonda() {
      clearTimers();
      state.clue = ''; state.deadline = null; state.result = null;
      state.guessTeams = []; state.reps = {}; state.guesses = {}; state.aims = {}; state.rechazo = {};
    }
    function startRound() {
      // Por tiempo los equipos psíquicos siguen rotando hasta que se acabe el reloj
      if (porReloj()) { const eq = equiposConGente(); while (eq.length && state.order.length < state.roundIdx + eq.length + 1) state.order.push(...eq); }
      // Se brinca a los equipos que se quedaron sin gente
      while (state.roundIdx < state.order.length && !teamPlayers(state.order[state.roundIdx], false).length) state.roundIdx++;
      if (state.roundIdx >= state.order.length) return finishGame();
      resetRonda();
      state.psyTeam = state.order[state.roundIdx];
      state.round = state.roundIdx + 1;
      drawCard();
      state.phase = 'psychic';
    }
    // ---------- modo por tiempo: al acabarse el reloj, se termina la ronda en curso y ya no empieza otra ----------
    const porReloj = () => state.settings.modo === 'tiempo' && !!state.finJuego;
    const tiempoAgotado = () => porReloj() && Date.now() >= state.finJuego;
    function armFinTimer() {
      if (room.finTimer) { clearTimeout(room.finTimer); room.finTimer = null; }
      if (!porReloj() || state.phase === 'lobby' || state.phase === 'finished') return;
      const ms = state.finJuego - Date.now();
      if (ms <= 0) return;
      // Avisa a todos cuando se acaba el tiempo (para que la pantalla diga "última ronda")
      room.finTimer = setTimeout(() => { room.finTimer = null; broadcast(); }, Math.min(ms + 50, 2 ** 31 - 1));
    }
    function nextRound() {
      if (tiempoAgotado()) return finishGame();
      state.roundIdx++;
      startRound();
    }
    function finishGame() { clearTimers(); if (room.finTimer) { clearTimeout(room.finTimer); room.finTimer = null; } state.phase = 'finished'; }
    function startGame() {
      for (const k of LLAVES) state.teams[k].score = 0;
      for (const p of Object.values(state.players)) p.yaRep = false;
      const eq = equiposConGente();
      state.order = [];
      const tiempo = state.settings.modo === 'tiempo';
      state.finJuego = tiempo ? Date.now() + state.settings.minutos * 60000 : null;
      for (let v = 0; v < (tiempo ? 1 : state.settings.vueltas); v++) state.order.push(...eq);
      state.roundIdx = 0;
      state.history = [];
      startRound();
    }
    function beginGuess(clue) {
      state.clue = String(clue || '').trim().slice(0, 200);
      // Adivinan los equipos con alguien conectado (o bots)
      state.guessTeams = llavesActivas().filter(k => k !== state.psyTeam && teamPlayers(k).length);
      state.reps = {}; state.guesses = {}; state.aims = {}; state.rechazo = {};
      for (const k of state.guessTeams) { state.reps[k] = pickRep(k); state.guesses[k] = { locked: false }; state.aims[k] = 90; }
      state.phase = 'guessing';
      state.deadline = Date.now() + GUESS_SECONDS * 1000;
      armGuessTimer();
      armBotLocks();
      if (!state.guessTeams.length) reveal();
    }
    function fijar(t, angle, por, auto) {
      state.guesses[t] = { locked: true, angle, by: por, auto: !!auto, at: Date.now() };
      state.aims[t] = angle;
      if (state.guessTeams.every(k => state.guesses[k] && state.guesses[k].locked)) {
        clearTimeout(room.guessTimer); room.guessTimer = null;
        state.deadline = null;
        // Un respiro para que en la pantalla se vea caer la última flecha
        clearTimeout(room.revealTimer);
        room.revealTimer = setTimeout(() => { room.revealTimer = null; if (state.phase === 'guessing') { reveal(); broadcast(); } }, 1500);
      }
    }
    function porTiempo() {
      // Los que no fijaron se quedan en el lugar libre más cercano a donde tenían su flecha
      const faltan = shuffle(state.guessTeams.filter(k => !(state.guesses[k] && state.guesses[k].locked)));
      for (const k of faltan) state.guesses[k] = { locked: true, angle: lugarLibreCerca(state.aims[k] ?? 90, k), by: '⏱ el tiempo', auto: true, at: Date.now() };
      reveal();
    }
    function reveal() {
      clearTimers();
      const filas = state.guessTeams.map(k => {
        const g = state.guesses[k];
        return { team: k, angle: g.angle, pts: scoreFor(g.angle, state.target), by: g.by, auto: g.auto, at: g.at };
      });
      const aciertos = filas.filter(f => f.pts > 0).length;
      const psiPts = aciertos * PSI_POR_EQUIPO;
      for (const f of filas) state.teams[f.team].score += f.pts;
      state.teams[state.psyTeam].score += psiPts;
      // De menos a más puntos: así se anuncian en la pantalla (suspenso)
      filas.sort((a, b) => a.pts - b.pts || Math.abs(b.angle - state.target) - Math.abs(a.angle - state.target));
      state.result = { target: state.target, filas, psy: { team: state.psyTeam, pts: psiPts, aciertos } };
      state.history.push({ round: state.round, card: activeSide(), clue: state.clue, ...state.result });
      state.deadline = null;
      state.phase = 'reveal';
    }

    // ---------- bots (partida de prueba) ----------
    function addBot(team) {
      const act = llavesActivas();
      if (!act.includes(team)) {
        const n = k => Object.values(state.players).filter(p => p.team === k).length;
        team = act.slice().sort((a, b) => n(a) - n(b))[0];
      }
      const usados = new Set(Object.values(state.players).map(p => p.name.toLowerCase()));
      let name = NOMBRES_BOT.find(n => !usados.has(n.toLowerCase()));
      for (let i = 2; !name; i++) { const base = NOMBRES_BOT.find(n => !usados.has((n + ' ' + i).toLowerCase())); if (base) name = base + ' ' + i; }
      const id = 'bot_' + uid();
      const ultimo = Math.max(0, ...Object.values(state.players).map(p => p.joinedAt || 0));
      state.players[id] = { id, name, team, connected: true, bot: true, joinedAt: Math.max(Date.now(), ultimo + 1) };
      return state.players[id];
    }
    const minus = s => (s.length > 1 && s[1] === s[1].toLowerCase() ? s[0].toLowerCase() + s.slice(1) : s);
    function pistaBot(lado, target) {
      const f = target / 180, izq = minus(lado.izquierda), der = minus(lado.derecha);
      const al = arr => arr[Math.floor(Math.random() * arr.length)];
      if (f < 0.1) return al([`Lo más ${izq} que existe`, `Totalmente ${izq}`]);
      if (f < 0.25) return al([`Muy ${izq}`, `Bastante ${izq}`]);
      if (f < 0.42) return al([`Algo ${izq}`, `Tirándole a ${izq}`]);
      if (f <= 0.58) return al([`Ni ${izq} ni ${der}`, 'Justo a la mitad']);
      if (f <= 0.75) return al([`Algo ${der}`, `Tirándole a ${der}`]);
      if (f <= 0.9) return al([`Muy ${der}`, `Bastante ${der}`]);
      return al([`Lo más ${der} que existe`, `Totalmente ${der}`]);
    }
    function agujaBot() {
      const psiBots = !humanosConectados(state.psyTeam).length;
      let a;
      if (psiBots && typeof state.target === 'number') a = state.target + (Math.random() + Math.random() + Math.random() - 1.5) * 18;
      else {
        const lado = activeSide() || {}, pista = (state.clue || '').toLowerCase();
        const tiene = s => s && pista.includes(String(s).toLowerCase());
        if (tiene(lado.izquierda) && !tiene(lado.derecha)) a = 25 + Math.random() * 45;
        else if (tiene(lado.derecha) && !tiene(lado.izquierda)) a = 110 + Math.random() * 45;
        else a = 30 + Math.random() * 120;
      }
      return Math.max(0, Math.min(180, Math.round(a * 10) / 10));
    }
    // Cada representante bot fija su flecha en un momento al azar (unos rápido, otros al final)
    function armBotLocks() {
      room.botLocks.forEach(clearTimeout); room.botLocks = [];
      if (state.phase !== 'guessing') return;
      const resta = state.deadline ? state.deadline - Date.now() : GUESS_SECONDS * 1000;
      for (const k of state.guessTeams) {
        const rep = state.players[repDe(k)];
        if (!rep || !rep.bot || (state.guesses[k] && state.guesses[k].locked)) continue;
        const ms = Math.min(resta - 1500, pausa(3000, Math.max(3500, resta * 0.8)));
        room.botLocks.push(setTimeout(() => {
          if (state.phase !== 'guessing' || state.guesses[k].locked) return;
          fijar(k, lugarLibreCerca(agujaBot(), k), rep.name);
          broadcast();
        }, Math.max(500, ms)));
      }
    }
    const claveRonda = () => [state.roundIdx, state.psyTeam, state.card ? state.card.lado1.izquierda : '', state.side || ''].join(':');
    function accionPendiente() {
      const t = state.psyTeam, k = claveRonda();
      if (state.phase === 'psychic' && t) {
        const humanos = humanosConectados(t), bots = teamPlayers(t).filter(p => p.bot);
        if (!humanos.length && bots.length) {
          if (!state.side) return { key: 'lado:' + k, ms: pausa(1500, 3500), run: () => chooseSide(Math.random() < 0.5 ? 'lado1' : 'lado2') };
          return { key: 'pista:' + k, ms: pausa(2000, 4000), run: () => beginGuess(pistaBot(activeSide(), state.target)) };
        }
        // Equipo psíquico sin señal: NO se salta su turno; se le espera (la tele puede saltarlo a mano)
      }
      const sinHumanos = !Object.values(state.players).some(p => !p.bot && p.connected);
      if (state.phase === 'reveal' && sinHumanos && Object.values(state.players).some(p => p.bot)) {
        return { key: 'sig:' + k, ms: pausa(6000, 8000), run: () => nextRound() };
      }
      return null;
    }
    function planBots() {
      const r = room;
      const a = accionPendiente();
      if (!a || !a.key.startsWith('sinsenal:')) r.sinSenalClave = null;
      if (!a) { if (r.botTimer) clearTimeout(r.botTimer); r.botTimer = null; r.botKey = null; r.botAt = null; return; }
      if (r.botKey === a.key && r.botTimer) return;
      if (r.botTimer) clearTimeout(r.botTimer);
      r.botKey = a.key; r.botAt = Date.now() + a.ms;
      r.botTimer = setTimeout(() => {
        r.botTimer = null; r.botKey = null; r.botAt = null;
        const ahora = accionPendiente();
        if (!ahora || ahora.key !== a.key) return planBots();
        ahora.run();
        broadcast();
      }, a.ms);
    }

    // ---------- cronómetro ----------
    function armGuessTimer() {
      if (room.guessTimer) { clearTimeout(room.guessTimer); room.guessTimer = null; }
      if (state.phase !== 'guessing' || !state.deadline) return;
      room.guessTimer = setTimeout(() => {
        room.guessTimer = null;
        if (state.phase !== 'guessing') return;
        porTiempo();
        broadcast();
      }, Math.max(0, state.deadline - Date.now()));
    }

    // ---------- vistas por cliente ----------
    function viewFor(client) {
      const me = client.playerId ? state.players[client.playerId] || null : null;
      const enPsi = !!(me && me.team === state.psyTeam);
      const revela = state.phase === 'reveal' || state.phase === 'finished';
      const verObjetivo = revela || (enPsi && !!state.side && (state.phase === 'psychic' || state.phase === 'guessing'));
      // Solo viajan las flechas FIJADAS; la que se está moviendo es secreta
      const fijas = {};
      for (const k of state.guessTeams) {
        const g = state.guesses[k];
        if (g && g.locked) fijas[k] = { angle: g.angle, by: g.by, auto: g.auto, at: g.at };
      }
      const reps = {};
      for (const k of state.guessTeams) { const p = state.players[state.reps[k]]; if (p) reps[k] = { id: p.id, name: p.name, bot: !!p.bot, connected: p.connected }; }
      return {
        phase: state.phase,
        settings: state.settings,
        maxTeams: MAX_EQUIPOS,
        teamKeys: llavesActivas(),
        teams: state.teams,
        players: Object.values(state.players).sort((a, b) => a.joinedAt - b.joinedAt),
        round: state.round,
        totalRounds: porReloj() ? null : state.order.length,
        restanteJuegoMs: porReloj() ? Math.max(0, state.finJuego - Date.now()) : null,
        psyTeam: state.psyTeam,
        nextPsyTeam: tiempoAgotado() ? null :  state.order[state.roundIdx + 1] || null,
        card: state.phase === 'lobby' || (state.phase === 'psychic' && !enPsi) ? null : activeSide(),
        cardSides: enPsi && state.phase === 'psychic' ? state.card : null,
        side: state.side,
        target: verObjetivo ? state.target : null,
        clue: state.clue,
        guessTeams: state.guessTeams,
        reps,
        fijas,
        miAim: me && state.aims[me.team] != null && !(state.guesses[me.team] && state.guesses[me.team].locked) ? state.aims[me.team] : null,
        rechazo: me ? state.rechazo[me.team] || null : null,
        result: state.result,
        history: state.history.map(h => ({ round: h.round, psy: h.psy, card: h.card, clue: h.clue })),
        wedge: WEDGE,
        separacion: SEPARACION,
        psiPorEquipo: PSI_POR_EQUIPO,
        decks: state.phase === 'lobby' ? listDecks() : undefined,
        remainingMs: state.phase === 'guessing' && state.deadline ? Math.max(0, state.deadline - Date.now()) : null,
        guessSeconds: GUESS_SECONDS,
        esperaPsiquicoMs: room.botKey && room.botKey.startsWith('sinsenal:') && room.botAt ? Math.max(0, room.botAt - Date.now()) : null,
        sala: room.code,
        joinUrl: opc.joinUrl(),
        me,
      };
    }
    function broadcast() {
      armFinTimer();
      planBots();
      saveState();
      for (const c of clients()) c.send({ type: 'state', state: viewFor(c) });
    }
    // La flecha secreta del representante: solo la ven los de su propio equipo
    function avisarAim(t, quien) {
      const aviso = { type: 'aim', team: t, angle: state.aims[t] };
      for (const c of conns.values()) { const p = state.players[c.playerId]; if (p && p.team === t && c !== quien) c.send(aviso); }
    }

    function quitarJugador(id) {
      if (!state.players[id]) return;
      log('salió:', state.players[id].name);
      delete state.players[id];
    }

    // ---------- acciones ----------
    function handle(client, msg) {
      const { type } = msg;
      if (type === 'hello') {
        if (client.role === 'player' && msg.playerId && state.players[msg.playerId]) {
          client.playerId = msg.playerId;
          state.players[msg.playerId].connected = true;
        }
        return broadcast();
      }
      if (type === 'join') {
        const name = String(msg.name || '').trim().slice(0, 24);
        const team = llavesActivas().includes(msg.team) ? msg.team : llavesActivas()[0];
        if (!name) return;
        let id = client.playerId && state.players[client.playerId] ? client.playerId : (msg.playerId && state.players[msg.playerId] ? msg.playerId : null);
        if (!id) {
          const mismo = Object.values(state.players).find(p => !p.bot && p.name.trim().toLowerCase() === name.toLowerCase());
          if (mismo) {
            for (const c of conns.values()) if (c !== client && c.playerId === mismo.id) {
              c.playerId = null;
              c.send({ type: 'kicked', message: `Alguien entró como "${mismo.name}" desde otro celular.` });
            }
            log('volvió a entrar:', mismo.name);
          }
          id = mismo ? mismo.id : uid();
        }
        if (!state.players[id]) state.players[id] = { id, joinedAt: Date.now() };
        const conserva = state.phase !== 'lobby' && state.players[id].team;
        const yaEstaba = state.players[id].name;
        Object.assign(state.players[id], { name: yaEstaba && yaEstaba.toLowerCase() === name.toLowerCase() ? yaEstaba : name, team: conserva || team, connected: true });
        client.playerId = id;
        client.send({ type: 'joined', playerId: id });
        return broadcast();
      }
      if (type === 'leave' && client.playerId) {
        quitarJugador(client.playerId);
        client.playerId = null;
        return broadcast();
      }

      const me = client.playerId ? state.players[client.playerId] : null;
      const enPsi = me && me.team === state.psyTeam;

      // Equipo psíquico: cualquiera del equipo saca la tarjeta, elige lado y manda la pista
      // Otra tarjeta (por si está muy difícil): el equipo psíquico o la tele, mientras no hayan mandado la pista
      if (type === 'redraw' && (enPsi || client.role === 'host') && state.phase === 'psychic') { drawCard(); return broadcast(); }
      if (type === 'chooseSide' && enPsi && state.phase === 'psychic' && !state.side) {
        if (msg.side !== 'lado1' && msg.side !== 'lado2') return;
        chooseSide(msg.side);
        return broadcast();
      }
      if (type === 'beginGuess' && enPsi && state.phase === 'psychic' && state.side) {
        beginGuess(msg.clue);
        return broadcast();
      }
      // Representante: mueve su flecha en secreto y la fija
      const esRep = me && state.phase === 'guessing' && state.guessTeams.includes(me.team) && repDe(me.team) === me.id;
      if (type === 'aim' && esRep && !state.guesses[me.team].locked) {
        const a = Number(msg.angle);
        if (!Number.isFinite(a)) return;
        state.aims[me.team] = Math.max(0, Math.min(180, Math.round(a * 10) / 10));
        saveState();
        return avisarAim(me.team, client);
      }
      if (type === 'lock' && esRep && !state.guesses[me.team].locked) {
        const a = Math.max(0, Math.min(180, Math.round(Number(msg.angle) * 10) / 10));
        if (!Number.isFinite(a)) return;
        if (!libre(a, me.team)) { state.rechazo[me.team] = Date.now(); state.aims[me.team] = a; return broadcast(); }
        fijar(me.team, a, me.name);
        return broadcast();
      }
      if (type === 'next' && state.phase === 'reveal' && (client.role === 'host' || enPsi)) {
        nextRound();
        return broadcast();
      }

      // ----- solo la tele -----
      if (client.role !== 'host') return;
      if (type === 'setup') {
        if (msg.names) for (const k of LLAVES) if (typeof msg.names[k] === 'string') state.teams[k].name = msg.names[k].trim().slice(0, 30) || NOMBRES_EQUIPO[LLAVES.indexOf(k)];
        if (msg.numTeams && state.phase === 'lobby') {
          state.settings.numTeams = Math.max(3, Math.min(MAX_EQUIPOS, Number(msg.numTeams) | 0));
          // Quien quedó en un equipo que ya no existe, pasa al equipo con menos gente
          const act = llavesActivas(), n = k => Object.values(state.players).filter(p => p.team === k).length;
          for (const p of Object.values(state.players)) if (!act.includes(p.team)) p.team = act.slice().sort((a, b) => n(a) - n(b))[0];
        }
        if (msg.modo === 'vueltas' || msg.modo === 'tiempo') state.settings.modo = msg.modo;
        if (msg.minutos) state.settings.minutos = Math.max(1, Math.min(300, Number(msg.minutos) | 0));
        if (msg.vueltas) state.settings.vueltas = Math.max(1, Math.min(4, Number(msg.vueltas) | 0));
        if (msg.deck && listDecks().some(d => d.id === msg.deck)) state.settings.deck = msg.deck;
        return broadcast();
      }
      if (type === 'moveTeam' && msg.playerId && state.players[msg.playerId] && llavesActivas().includes(msg.team) && state.phase === 'lobby') {
        state.players[msg.playerId].team = msg.team;
        return broadcast();
      }
      if (type === 'start' && state.phase === 'lobby') {
        if (equiposConGente().length < 2) return;
        startGame();
        return broadcast();
      }
      if (type === 'addBot' && state.phase !== 'finished') {
        if (Object.keys(state.players).length >= 80) return;
        addBot(msg.team);
        return broadcast();
      }
      if (type === 'testGame' && state.phase === 'lobby') {
        for (const k of llavesActivas()) while (teamPlayers(k).length < 3) addBot(k);
        log('PARTIDA DE PRUEBA con bots');
        startGame();
        return broadcast();
      }
      if (type === 'forceReveal' && state.phase === 'guessing') { porTiempo(); return broadcast(); }
      if (type === 'repeatTurn' && ['psychic', 'guessing', 'reveal'].includes(state.phase)) {
        if (state.phase === 'reveal' && state.result) {
          for (const f of state.result.filas) state.teams[f.team].score -= f.pts;
          state.teams[state.result.psy.team].score -= state.result.psy.pts;
          state.history.pop();
        }
        // Mismo equipo psíquico, tarjeta nueva; los representantes vuelven a ser los mismos
        const reps = { ...state.reps };
        for (const id of Object.values(reps)) if (state.players[id]) state.players[id].yaRep = false;
        startRound();
        return broadcast();
      }
      // Elegir a mano qué equipo es el psíquico (por si se saltó a alguien): se regresa a su lugar en el orden
      // y de ahí se sigue normal. Los puntos ya dados se quedan.
      if (type === 'setPsy' && ['psychic', 'guessing', 'reveal'].includes(state.phase) && llavesActivas().includes(msg.team) && teamPlayers(msg.team, false).length) {
        let idx = -1;
        for (let i = Math.min(state.roundIdx, state.order.length - 1); i >= 0; i--) if (state.order[i] === msg.team) { idx = i; break; }
        if (idx < 0) idx = state.order.indexOf(msg.team, state.roundIdx);
        if (idx < 0) { state.order.splice(state.roundIdx + 1, 0, msg.team); idx = state.roundIdx + 1; }
        // Si había una ronda a medias (sin destapar), no cuenta
        state.roundIdx = idx;
        startRound();
        return broadcast();
      }
      if (type === 'skipTurn' && ['psychic', 'guessing'].includes(state.phase)) { nextRound(); return broadcast(); }
      if (type === 'endGame' && ['psychic', 'guessing', 'reveal'].includes(state.phase)) { finishGame(); return broadcast(); }
      if (type === 'kick' && msg.playerId) {
        quitarJugador(msg.playerId);
        for (const c of conns.values()) if (c.playerId === msg.playerId) { c.playerId = null; c.send({ type: 'kicked' }); }
        return broadcast();
      }
      if (type === 'reset') {
        clearTimers();
        if (room.finTimer) { clearTimeout(room.finTimer); room.finTimer = null; }
        state = freshState(true);
        return broadcast();
      }
    }

    function cerrar(c) {
      conns.delete(c.conn);
      if (c.playerId && state.players[c.playerId]) {
        const still = [...conns.values()].some(x => x.playerId === c.playerId);
        if (!still) state.players[c.playerId].connected = false;
      }
      broadcast();
    }

    // al arrancar: si se recuperó una ronda a medias, el reloj y los bots siguen
    setTimeout(() => {
      if (state.phase === 'guessing') {
        if (state.guessTeams.every(k => state.guesses[k] && state.guesses[k].locked)) reveal();
        else { armGuessTimer(); armBotLocks(); }
      }
      broadcast();
    }, 0);

    return {
      host(msg) { try { handle(hostClient, msg); } catch (e) { console.error(e); } },
      celular(conn, msg) {
        conn = String(conn || '').slice(0, 40);
        if (!conn) return;
        let c = conns.get(conn);
        const nueva = !c;
        if (nueva) {
          c = { conn, role: 'player', playerId: null, visto: 0, send: m => opc.enviarA(conn, m) };
          conns.set(conn, c);
        }
        c.visto = Date.now();
        try {
          if (nueva && msg.type !== 'hello') handle(c, { type: 'hello', playerId: msg.playerId });
          if (msg.type === 'latido') {
            if (c.playerId && state.players[c.playerId] && !state.players[c.playerId].connected) { state.players[c.playerId].connected = true; broadcast(); }
            return;
          }
          handle(c, msg);
        } catch (e) { console.error(e); }
      },
      revisarSenal() {
        for (const c of [...conns.values()]) if (Date.now() - c.visto > SIN_SENAL_MS) cerrar(c);
      },
    };
  }

  return { crear };
})();

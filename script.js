/* ============================================================
   NEXUS//HAND — application logic
   ============================================================ */

(() => {
  'use strict';

  /* ---------- DOM refs ---------- */
  const video = document.getElementById('video');
  const overlay = document.getElementById('overlay');
  const fx = document.getElementById('fx');
  const octx = overlay.getContext('2d');
  const fxctx = fx.getContext('2d');
  const viewport = document.getElementById('viewport');

  const bootOverlay = document.getElementById('boot-overlay');
  const btnStart = document.getElementById('btn-start');
  const bootStatus = document.getElementById('boot-status');

  const badgeStatus = document.getElementById('badge-status');
  const badgeDot = document.getElementById('badge-dot');
  const badgeStatusText = document.getElementById('badge-status-text');

  const telFps = document.getElementById('tel-fps');
  const telLatency = document.getElementById('tel-latency');
  const telConfidence = document.getElementById('tel-confidence');
  const telHandcount = document.getElementById('tel-handcount');
  const telHandedness = document.getElementById('tel-handedness');
  const telemetryStrip = document.getElementById('telemetry-strip');

  const gestureCallout = document.getElementById('gesture-callout');
  const gestureCalloutName = document.getElementById('gesture-callout-name');
  const pinchFill = document.getElementById('pinch-fill');
  const pinchValue = document.getElementById('pinch-value');
  const footerNote = document.getElementById('footer-note');

  const gestureGrid = document.getElementById('gesture-grid');
  const scanlinesEl = document.getElementById('scanlines');

  const btnAudio = document.getElementById('btn-audio');
  const btnFullscreen = document.getElementById('btn-fullscreen');
  const btnSnapshot = document.getElementById('btn-snapshot');
  const snapshotHint = document.getElementById('snapshot-hint');
  const btnInspector = document.getElementById('btn-inspector');
  const drawer = document.getElementById('drawer');
  const btnCloseDrawer = document.getElementById('btn-close-drawer');
  const drawerBody = document.getElementById('drawer-body');
  const drawerEmpty = document.getElementById('drawer-empty');

  const themeSwitch = document.getElementById('theme-switch');
  const snapshotCanvas = document.getElementById('snapshot-canvas');

  const toggleBones = document.getElementById('toggle-bones');
  const toggleJoints = document.getElementById('toggle-joints');
  const toggleTrails = document.getElementById('toggle-trails');
  const toggleTelemetry = document.getElementById('toggle-telemetry');
  const toggleScanlines = document.getElementById('toggle-scanlines');

  /* ---------- Gesture library ---------- */
  const GESTURES = [
    { id: 'open_palm', name: 'Open Palm', hint: '5 fingers extended' },
    { id: 'fist', name: 'Fist', hint: '0 fingers extended' },
    { id: 'pinch', name: 'Pinch', hint: 'thumb + index contact' },
    { id: 'pointing', name: 'Pointing', hint: 'index only' },
    { id: 'peace', name: 'Peace / Victory', hint: 'index + middle' },
    { id: 'thumbs_up', name: 'Thumbs Up', hint: 'thumb vertical' },
    { id: 'rock_on', name: 'Rock On', hint: 'index + pinky' },
    { id: 'shaka', name: 'Shaka', hint: 'thumb + pinky' },
    { id: 'finger_gun', name: 'Finger Gun', hint: 'thumb + index line' },
  ];

  GESTURES.forEach(g => {
    const card = document.createElement('div');
    card.className = 'gesture-card';
    card.id = `gcard-${g.id}`;
    card.innerHTML = `<span class="g-name">${g.name}</span><span class="g-hint">${g.hint}</span>`;
    gestureGrid.appendChild(card);
  });

  /* ---------- State ---------- */
  const state = {
    running: false,
    audioOn: true,
    layers: { bones: true, joints: true, trails: true, telemetry: true, scanlines: true },
    theme: 'cyber-neon',
    lastGesture: { Left: null, Right: null },
    smoothed: {}, // handKey -> array of 21 {x,y,z}
    fps: { last: performance.now(), frames: 0, value: 0 },
    latencyMs: 0,
    trailPoints: [], // {x,y,age}
  };

  const EMA_ALPHA = 0.45;

  /* ---------- Hand connections (MediaPipe topology) ---------- */
  const CONNECTIONS = [
    [0,1],[1,2],[2,3],[3,4],           // thumb
    [0,5],[5,6],[6,7],[7,8],           // index
    [5,9],[9,10],[10,11],[11,12],      // middle
    [9,13],[13,14],[14,15],[15,16],    // ring
    [13,17],[17,18],[18,19],[19,20],   // pinky
    [0,17]                              // palm base
  ];
  const FINGER_TIPS = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };

  /* ============================================================
     THEME SWITCHER
     ============================================================ */
  function setTheme(name) {
    state.theme = name;
    document.body.setAttribute('data-theme', name);
    [...themeSwitch.children].forEach(btn => {
      btn.classList.toggle('active', btn.dataset.themeSet === name);
    });
  }
  themeSwitch.addEventListener('click', (e) => {
    const btn = e.target.closest('.theme-dot');
    if (!btn) return;
    setTheme(btn.dataset.themeSet);
  });
  setTheme('cyber-neon');

  /* ============================================================
     LAYER TOGGLES
     ============================================================ */
  toggleBones.addEventListener('change', () => state.layers.bones = toggleBones.checked);
  toggleJoints.addEventListener('change', () => state.layers.joints = toggleJoints.checked);
  toggleTrails.addEventListener('change', () => state.layers.trails = toggleTrails.checked);
  toggleTelemetry.addEventListener('change', () => {
    state.layers.telemetry = toggleTelemetry.checked;
    telemetryStrip.classList.toggle('off', !state.layers.telemetry);
  });
  toggleScanlines.addEventListener('change', () => {
    state.layers.scanlines = toggleScanlines.checked;
    scanlinesEl.classList.toggle('off', !state.layers.scanlines);
  });

  /* ============================================================
     AUDIO — procedural Web Audio FX
     ============================================================ */
  let actx = null;
  function ensureAudio() {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  }

  function beep({ freq = 440, dur = 0.12, type = 'sine', gain = 0.06, glide = null, delay = 0 }) {
    if (!state.audioOn || !actx) return;
    const t0 = actx.currentTime + delay;
    const osc = actx.createOscillator();
    const g = actx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (glide) osc.frequency.exponentialRampToValueAtTime(glide, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(actx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function sfxCameraLock() {
    beep({ freq: 320, glide: 900, dur: 0.16, type: 'sine', gain: 0.05 });
    beep({ freq: 640, dur: 0.1, type: 'triangle', gain: 0.03, delay: 0.05 });
  }

  const GESTURE_SFX = {
    open_palm:  { freq: 520, glide: 720, type: 'sine' },
    fist:       { freq: 180, glide: 90,  type: 'square', gain: 0.045 },
    pinch:      { freq: 900, glide: 1300, type: 'sine', dur: 0.08 },
    pointing:   { freq: 700, glide: 760, type: 'triangle' },
    peace:      { freq: 600, glide: 900, type: 'triangle' },
    thumbs_up:  { freq: 440, glide: 880, type: 'sine' },
    rock_on:    { freq: 220, glide: 660, type: 'sawtooth', gain: 0.035 },
    shaka:      { freq: 380, glide: 560, type: 'sine' },
    finger_gun: { freq: 1000, glide: 260, type: 'square', dur: 0.09, gain: 0.045 },
  };
  function sfxGesture(id) {
    const cfg = GESTURE_SFX[id];
    if (!cfg) return;
    beep({ dur: 0.13, gain: 0.05, ...cfg });
  }

  btnAudio.addEventListener('click', () => {
    state.audioOn = !state.audioOn;
    btnAudio.setAttribute('aria-pressed', String(state.audioOn));
    if (state.audioOn) { ensureAudio(); beep({ freq: 500, glide: 700, dur: 0.08, gain: 0.04 }); }
  });

  /* ============================================================
     CAMERA + MEDIAPIPE
     ============================================================ */
  let hands = null;
  let camera = null;

  async function initTracker() {
    bootStatus.textContent = 'Requesting camera permission…';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false
      });
      video.srcObject = stream;
      await video.play();
    } catch (err) {
      bootStatus.textContent = '';
      const msg = document.getElementById('boot-copy');
      msg.innerHTML = `<strong style="color:var(--accent-b)">Camera access denied or unavailable.</strong><br>Please allow camera permissions in your browser's address-bar / site settings and reload the page. (${err.name || 'Error'})`;
      btnStart.textContent = 'Retry';
      return;
    }

    bootStatus.textContent = 'Loading neural landmark model…';

    hands = new Hands({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${file}`
    });
    hands.setOptions({
      maxNumHands: 2,
      modelComplexity: 1,
      minDetectionConfidence: 0.6,
      minTrackingConfidence: 0.55,
    });
    hands.onResults(onResults);

    camera = new Camera(video, {
      onFrame: async () => {
        frameSentAt = performance.now();
        await hands.send({ image: video });
      },
      width: 1280,
      height: 720,
    });

    await camera.start();
    resizeCanvases();
    window.addEventListener('resize', resizeCanvases);

    ensureAudio();
    sfxCameraLock();

    bootOverlay.classList.add('hidden');
    state.running = true;
    badgeStatus.classList.add('live');
    badgeStatusText.textContent = 'TRACKING LIVE';
    footerNote.textContent = 'SEARCHING FOR HAND SIGNATURE…';

    requestAnimationFrame(fxLoop);
  }

  btnStart.addEventListener('click', initTracker);

  function resizeCanvases() {
    const rect = viewport.getBoundingClientRect();
    [overlay, fx].forEach(c => {
      c.width = rect.width * devicePixelRatio;
      c.height = rect.height * devicePixelRatio;
    });
  }

  /* ============================================================
     LANDMARK SMOOTHING (EMA)
     ============================================================ */
  function smoothLandmarks(key, landmarks) {
    if (!state.smoothed[key]) {
      state.smoothed[key] = landmarks.map(p => ({ ...p }));
      return state.smoothed[key];
    }
    const prev = state.smoothed[key];
    const out = landmarks.map((p, i) => ({
      x: prev[i].x + (p.x - prev[i].x) * EMA_ALPHA,
      y: prev[i].y + (p.y - prev[i].y) * EMA_ALPHA,
      z: prev[i].z + (p.z - prev[i].z) * EMA_ALPHA,
    }));
    state.smoothed[key] = out;
    return out;
  }

  /* ============================================================
     GESTURE RECOGNITION (geometric)
     ============================================================ */
  function dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
  }

  function recognizeGesture(lm, handedness) {
    // handedness: 'Left' | 'Right' as reported by MediaPipe (mirrored already accounted for by camera flip)
    const wrist = lm[0];
    const palmSize = dist(lm[0], lm[9]) || 0.001;

    // finger extension: tip further from wrist than pip, scaled by palm size
    const extended = {};
    ['index', 'middle', 'ring', 'pinky'].forEach(f => {
      const tipIdx = FINGER_TIPS[f];
      const pipIdx = tipIdx - 2;
      extended[f] = dist(lm[tipIdx], wrist) > dist(lm[pipIdx], wrist) * 1.06;
    });
    // thumb: compare tip-to-pinky-mcp distance vs ip-to-pinky-mcp (works regardless of handedness mirroring)
    const thumbTip = lm[4], thumbIp = lm[3], thumbMcp = lm[2];
    extended.thumb = dist(thumbTip, lm[17]) > dist(thumbMcp, lm[17]) * 1.0;

    const pinchDist = dist(lm[4], lm[8]) / palmSize;
    const isPinching = pinchDist < 0.55;

    const nExtended = Object.values(extended).filter(Boolean).length;

    let gesture = null;

    if (isPinching && !extended.middle && !extended.ring) {
      gesture = 'pinch';
    } else if (nExtended === 4 && extended.thumb) {
      gesture = 'open_palm';
    } else if (nExtended === 0 && !extended.thumb) {
      gesture = 'fist';
    } else if (extended.index && !extended.middle && !extended.ring && !extended.pinky && !extended.thumb) {
      gesture = 'pointing';
    } else if (extended.index && extended.middle && !extended.ring && !extended.pinky) {
      gesture = 'peace';
    } else if (extended.thumb && !extended.index && !extended.middle && !extended.ring && !extended.pinky) {
      // thumb up: check verticality (tip above ip in image space -> smaller y)
      gesture = (thumbTip.y < thumbIp.y - 0.02) ? 'thumbs_up' : 'shaka';
    } else if (extended.index && extended.pinky && !extended.middle && !extended.ring) {
      gesture = extended.thumb ? 'rock_on' : 'rock_on';
    } else if (extended.thumb && extended.pinky && !extended.index && !extended.middle && !extended.ring) {
      gesture = 'shaka';
    } else if (extended.thumb && extended.index && !extended.middle && !extended.ring && !extended.pinky) {
      gesture = 'finger_gun';
    }

    return { gesture, pinchDist, extended };
  }

  /* ============================================================
     RENDERING — glowing skeleton
     ============================================================ */
  function themeColors() {
    const cs = getComputedStyle(document.body);
    return {
      a: cs.getPropertyValue('--accent-a').trim() || '#00fff2',
      b: cs.getPropertyValue('--accent-b').trim() || '#ff00e6',
    };
  }

  function toPixel(pt, w, h) {
    // video is mirrored via CSS (scaleX(-1)); mirror x here so overlay matches
    return { x: (1 - pt.x) * w, y: pt.y * h };
  }

  function drawHand(ctx, lm, w, h, colors, pulse) {
    const pts = lm.map(p => toPixel(p, w, h));

    if (state.layers.bones) {
      ctx.lineCap = 'round';
      CONNECTIONS.forEach(([i, j]) => {
        const p1 = pts[i], p2 = pts[j];
        const grad = ctx.createLinearGradient(p1.x, p1.y, p2.x, p2.y);
        grad.addColorStop(0, colors.a);
        grad.addColorStop(1, colors.b);
        ctx.strokeStyle = grad;
        ctx.shadowColor = colors.a;
        ctx.shadowBlur = 14;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      });
    }

    if (state.layers.joints) {
      pts.forEach((p, i) => {
        const isTip = [4, 8, 12, 16, 20].includes(i);
        const isWrist = i === 0;
        const r = isTip ? 5.5 : isWrist ? 6 : 3.4;
        ctx.beginPath();
        ctx.fillStyle = isTip ? colors.b : '#eafcff';
        ctx.shadowColor = isTip ? colors.b : colors.a;
        ctx.shadowBlur = isTip ? 16 : 8;
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();

        if (isTip) {
          // energy ring
          const ringR = r + 6 + Math.sin(pulse + i) * 2.2;
          ctx.beginPath();
          ctx.strokeStyle = colors.b;
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = 1.4;
          ctx.shadowBlur = 10;
          ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      });
    }
    ctx.shadowBlur = 0;
    return pts;
  }

  function drawPinchArc(ctx, pts, colors, pinchDist) {
    const thumb = pts[4], index = pts[8];
    ctx.beginPath();
    const grad = ctx.createLinearGradient(thumb.x, thumb.y, index.x, index.y);
    grad.addColorStop(0, colors.a);
    grad.addColorStop(1, colors.b);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2;
    ctx.setLineDash([2, 6]);
    ctx.shadowColor = colors.b;
    ctx.shadowBlur = pinchDist < 0.55 ? 20 : 6;
    ctx.moveTo(thumb.x, thumb.y);
    ctx.lineTo(index.x, index.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;

    if (pinchDist < 0.55) {
      const mx = (thumb.x + index.x) / 2, my = (thumb.y + index.y) / 2;
      ctx.beginPath();
      ctx.fillStyle = colors.b;
      ctx.shadowColor = colors.b;
      ctx.shadowBlur = 18;
      ctx.arc(mx, my, 4 + (1 - pinchDist) * 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  /* ---------- particle trails ---------- */
  function updateTrails(pts) {
    if (!state.layers.trails) { state.trailPoints.length = 0; return; }
    const tip = pts[8]; // index tip as emitter
    if (tip) state.trailPoints.push({ x: tip.x, y: tip.y, age: 0 });
    state.trailPoints.forEach(p => p.age += 1);
    state.trailPoints = state.trailPoints.filter(p => p.age < 26).slice(-60);
  }

  function drawTrails(ctx, colors) {
    if (!state.layers.trails) return;
    state.trailPoints.forEach(p => {
      const t = 1 - p.age / 26;
      ctx.beginPath();
      ctx.fillStyle = colors.a;
      ctx.globalAlpha = t * 0.35;
      ctx.shadowColor = colors.a;
      ctx.shadowBlur = 8;
      ctx.arc(p.x, p.y, 2.5 * t, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  /* ============================================================
     MAIN RESULTS HANDLER
     ============================================================ */
  let frameSentAt = 0;
  let anyHandEver = false;

  function onResults(results) {
    const now = performance.now();
    state.latencyMs = Math.round(now - frameSentAt);

    // FPS
    state.fps.frames++;
    if (now - state.fps.last >= 500) {
      state.fps.value = Math.round((state.fps.frames * 1000) / (now - state.fps.last));
      state.fps.frames = 0;
      state.fps.last = now;
    }

    const w = overlay.width, h = overlay.height;
    octx.clearRect(0, 0, w, h);
    octx.save();
    octx.scale(devicePixelRatio, devicePixelRatio);
    const cssW = w / devicePixelRatio, cssH = h / devicePixelRatio;

    const colors = themeColors();
    const pulse = now / 260;

    const numHands = results.multiHandLandmarks ? results.multiHandLandmarks.length : 0;
    updateTelemetry(numHands, results);

    if (numHands === 0) {
      footerNote.textContent = anyHandEver ? 'SIGNAL LOST — REACQUIRING…' : 'SEARCHING FOR HAND SIGNATURE…';
      gestureCallout.classList.remove('show');
      pinchFill.style.width = '0%';
      pinchValue.textContent = '0%';
      updateGestureCards(null);
      updateDrawer([]);
      octx.restore();
      return;
    }
    anyHandEver = true;
    footerNote.textContent = `TRACKING ${numHands} HAND${numHands > 1 ? 'S' : ''} — LOCKED`;

    const drawerHands = [];
    let calloutSet = false;

    results.multiHandLandmarks.forEach((rawLm, idx) => {
      const handednessInfo = results.multiHandedness[idx];
      // MediaPipe reports handedness from the camera's (unmirrored) perspective;
      // since our video is mirrored for a natural selfie view, flip the label.
      const label = handednessInfo.label === 'Left' ? 'Right' : 'Left';
      const key = `${label}_${idx}`;

      const lm = smoothLandmarks(key, rawLm);
      const pts = drawHand(octx, lm, cssW, cssH, idx === 0 ? colors : { a: colors.b, b: colors.a }, pulse);
      updateTrails(pts);
      drawTrails(octx, colors);

      const { gesture, pinchDist, extended } = recognizeGesture(lm, label);
      drawPinchArc(octx, pts, colors, pinchDist);

      if (idx === 0) {
        const pinchPct = Math.max(0, Math.min(100, Math.round((1 - Math.min(pinchDist, 1)) * 100)));
        pinchFill.style.width = pinchPct + '%';
        pinchValue.textContent = pinchPct + '%';
      }

      if (gesture && gesture !== state.lastGesture[label]) {
        sfxGesture(gesture);
        state.lastGesture[label] = gesture;
      } else if (!gesture) {
        state.lastGesture[label] = null;
      }

      if (gesture && !calloutSet) {
        const meta = GESTURES.find(g => g.id === gesture);
        gestureCalloutName.textContent = `${meta.name} · ${label.toUpperCase()}`;
        gestureCallout.classList.add('show');
        calloutSet = true;
      }

      updateGestureCards(gesture);

      drawerHands.push({ label, lm, confidence: handednessInfo.score });
    });

    if (!calloutSet) gestureCallout.classList.remove('show');

    octx.restore();
    updateDrawer(drawerHands);
  }

  function updateTelemetry(numHands, results) {
    if (!state.layers.telemetry) return;
    telFps.textContent = String(state.fps.value).padStart(2, '0');
    telLatency.innerHTML = `${state.latencyMs}<small>ms</small>`;
    telHandcount.textContent = String(numHands);

    if (numHands > 0) {
      const scores = results.multiHandedness.map(h => h.score);
      const avgConf = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100);
      telConfidence.innerHTML = `${avgConf}<small>%</small>`;
      const labels = results.multiHandedness.map(h => (h.label === 'Left' ? 'R' : 'L'));
      telHandedness.textContent = labels.join(' / ');
    } else {
      telConfidence.innerHTML = `--<small>%</small>`;
      telHandedness.textContent = '--';
    }
  }

  function updateGestureCards(activeId) {
    GESTURES.forEach(g => {
      document.getElementById(`gcard-${g.id}`).classList.toggle('active', g.id === activeId);
    });
  }

  function updateDrawer(hands) {
    if (!drawer.classList.contains('open')) return;
    if (hands.length === 0) {
      drawerBody.innerHTML = '';
      drawerBody.appendChild(drawerEmpty);
      return;
    }
    drawerBody.innerHTML = '';
    hands.forEach(({ label, lm, confidence }) => {
      const block = document.createElement('div');
      block.className = 'hand-block';
      const title = document.createElement('p');
      title.className = 'hand-block-title';
      title.textContent = `${label} hand · ${Math.round(confidence * 100)}% confidence`;
      block.appendChild(title);
      lm.forEach((p, i) => {
        const row = document.createElement('div');
        row.className = 'lm-row';
        row.innerHTML = `<span>${i}</span><span>${p.x.toFixed(3)}</span><span>${p.y.toFixed(3)}</span><span>${p.z.toFixed(3)}</span>`;
        block.appendChild(row);
      });
      drawerBody.appendChild(block);
    });
  }

  /* ============================================================
     FX LOOP — ambient scanline shimmer on fx canvas (lightweight)
     ============================================================ */
  function fxLoop() {
    if (state.running) {
      const w = fx.width, h = fx.height;
      fxctx.clearRect(0, 0, w, h);
    }
    requestAnimationFrame(fxLoop);
  }

  /* ============================================================
     DRAWER TOGGLE
     ============================================================ */
  btnInspector.addEventListener('click', () => {
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
  });
  btnCloseDrawer.addEventListener('click', () => {
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
  });

  /* ============================================================
     FULLSCREEN
     ============================================================ */
  btnFullscreen.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.getElementById('app').requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  });

  /* ============================================================
     SNAPSHOT
     ============================================================ */
  btnSnapshot.addEventListener('click', () => {
    const rect = viewport.getBoundingClientRect();
    snapshotCanvas.width = rect.width;
    snapshotCanvas.height = rect.height;
    const sctx = snapshotCanvas.getContext('2d');

    // draw mirrored video frame
    sctx.save();
    sctx.translate(rect.width, 0);
    sctx.scale(-1, 1);
    sctx.drawImage(video, 0, 0, rect.width, rect.height);
    sctx.restore();

    // draw HUD overlay (already mirrored to match)
    sctx.drawImage(overlay, 0, 0, overlay.width, overlay.height, 0, 0, rect.width, rect.height);

    const url = snapshotCanvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-hand-${Date.now()}.png`;
    a.click();

    snapshotHint.textContent = 'Snapshot saved ✓';
    beep({ freq: 1200, glide: 400, dur: 0.09, gain: 0.05 });
    setTimeout(() => (snapshotHint.textContent = ''), 2400);
  });

})();

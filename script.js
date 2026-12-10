(function () {
  "use strict";

  var METHODS = {
    ach: {
      id: "ach",
      name: "Bank transfer (ACH)",
      short: "bank transfer",
      desc: "No fee · 1–3 business days",
      arrives: "1–3 business days",
      fee: "$0.00"
    },
    wire: {
      id: "wire",
      name: "Wire transfer",
      short: "wire transfer",
      desc: "Same day · bank fees may apply",
      arrives: "Same day",
      fee: "$0.00 (bank fees may apply)"
    },
    debit: {
      id: "debit",
      name: "Debit card",
      short: "debit card",
      desc: "Instant · card limits apply",
      arrives: "Instant",
      fee: "$0.00"
    }
  };

  var VIEW_LABELS = {
    action: "12 · Action required",
    upload: "12 · Upload ID",
    camera: "12 · Camera scan",
    processing: "12 · Checking ID",
    failed: "12 · Scan issue",
    review: "13 · Under review",
    verified: "14 · Ready to fund",
    funded: "14 · Funded"
  };

  var state = {
    dev: "desktop",
    view: "action",
    fails: 0,
    front: null,
    back: null,
    cam: { side: "front", locked: false, flash: false },
    amount: 500,
    amountRaw: "500",
    method: "ach",
    sheet: null,
    stream: null
  };

  var ui = {
    simFail: false,
    useRealCam: false,
    procStep: 0,
    sourceLabel: "from your phone scan",
    uploadTarget: "front",
    uploadErrors: { front: "", back: "" },
    smsValue: "",
    smsError: "",
    toastText: "",
    toastId: 0
  };

  var timers = [];

  function addTimer(fn, ms) {
    var id = window.setTimeout(function () {
      timers = timers.filter(function (t) { return t !== id; });
      fn();
    }, ms);
    timers.push(id);
    return id;
  }

  function clearAllTimers() {
    while (timers.length) {
      window.clearTimeout(timers.pop());
    }
  }

  function stopCameraStream() {
    if (state.stream) {
      try {
        var tracks = state.stream.getTracks();
        for (var i = 0; i < tracks.length; i++) {
          tracks[i].stop();
        }
      } catch (e) {}
      state.stream = null;
    }
  }

  function showToast(msg) {
    ui.toastText = msg;
    ui.toastId += 1;
    var currentId = ui.toastId;
    renderToastOnly();
    window.setTimeout(function () {
      if (ui.toastId === currentId) {
        ui.toastText = "";
        renderToastOnly();
      }
    }, 2400);
  }

  function renderToastOnly() {
    var existing = document.getElementById("proto-toast");
    if (existing) existing.remove();
    if (!ui.toastText) return;
    var div = document.createElement("div");
    div.id = "proto-toast";
    div.setAttribute("role", "status");
    div.setAttribute("aria-live", "polite");
    div.className = state.dev === "mobile" ? "toast-mob" : "toast-desk";
    div.textContent = ui.toastText;
    if (state.dev === "mobile") {
      var screen = document.querySelector(".phone-screen");
      if (screen) {
        screen.appendChild(div);
        return;
      }
    }
    document.body.appendChild(div);
  }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatMoney(num) {
    var n = Number(num) || 0;
    return "$" + n.toLocaleString("en-US", {
      minimumFractionDigits: n % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
  }

  function closestEl(target, selector) {
    if (!target) return null;
    var el = target.nodeType === 1 ? target : target.parentElement;
    return el && el.closest ? el.closest(selector) : null;
  }

  function goTo(viewName) {
    clearAllTimers();
    if (state.view === "camera" && viewName !== "camera") {
      stopCameraStream();
    }
    state.sheet = null;
    state.view = viewName;

    if (viewName === "camera") {
      state.cam.side = "front";
      state.cam.locked = false;
      render();
      initCameraIfNeeded();
      return;
    }

    if (viewName === "processing") {
      startProcessingSequence();
      return;
    }

    render();
  }

  function restartAll() {
    clearAllTimers();
    stopCameraStream();
    state.view = "action";
    state.fails = 0;
    state.front = null;
    state.back = null;
    state.cam = { side: "front", locked: false, flash: false };
    state.amount = 500;
    state.amountRaw = "500";
    state.method = "ach";
    state.sheet = null;
    ui.procStep = 0;
    ui.sourceLabel = "from your phone scan";
    ui.uploadErrors = { front: "", back: "" };
    ui.smsValue = "";
    ui.smsError = "";
    ui.toastText = "";
    render();
    showToast("Prototype restarted");
  }

  function startProcessingSequence() {
    ui.procStep = 0;
    render();

    addTimer(function () {
      ui.procStep = 1;
      render();
    }, 900);

    addTimer(function () {
      ui.procStep = 2;
      render();
    }, 1800);

    addTimer(function () {
      ui.procStep = 3;
      render();
    }, 2700);

    addTimer(function () {
      if (ui.simFail && state.fails < 2) {
        state.fails += 1;
        state.view = "failed";
        render();
      } else {
        state.view = "review";
        render();
      }
    }, 3300);
  }

  function initCameraIfNeeded() {
    if (!ui.useRealCam) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast("Camera unavailable — using simulated view");
      return;
    }
    try {
      navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false })
        .then(function (stream) {
          if (state.view !== "camera") {
            stream.getTracks().forEach(function (t) { t.stop(); });
            return;
          }
          state.stream = stream;
          var vid = document.getElementById("cam-video-el");
          if (vid) {
            vid.srcObject = stream;
            vid.play().catch(function () {});
          }
        })
        .catch(function () {
          showToast("Camera blocked or unavailable — using simulated view");
        });
    } catch (e) {
      showToast("Camera unavailable — using simulated view");
    }
  }

  function drawQrCode() {
    var canvas = document.getElementById("qr-canvas");
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext("2d");
    var size = 96;
    var cells = 21;
    var cell = Math.floor(size / cells);
    var offset = Math.floor((size - cells * cell) / 2);

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#0F1B2D";

    function finder(gx, gy) {
      ctx.fillStyle = "#0F1B2D";
      ctx.fillRect(offset + gx * cell, offset + gy * cell, 7 * cell, 7 * cell);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(offset + (gx + 1) * cell, offset + (gy + 1) * cell, 5 * cell, 5 * cell);
      ctx.fillStyle = "#0F1B2D";
      ctx.fillRect(offset + (gx + 2) * cell, offset + (gy + 2) * cell, 3 * cell, 3 * cell);
    }

    var seed = 4219;
    function nextRand() {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    }

    for (var y = 0; y < cells; y++) {
      for (var x = 0; x < cells; x++) {
        var inTL = x < 8 && y < 8;
        var inTR = x >= cells - 8 && y < 8;
        var inBL = x < 8 && y >= cells - 8;
        if (inTL || inTR || inBL) continue;
        if (nextRand() > 0.48) {
          ctx.fillRect(offset + x * cell, offset + y * cell, cell, cell);
        }
      }
    }

    finder(0, 0);
    finder(cells - 7, 0);
    finder(0, cells - 7);
  }

  function generateSampleIdDataUrl(sideLabel, nameText, idNum) {
    var c = document.createElement("canvas");
    c.width = 480;
    c.height = 300;
    var ctx = c.getContext("2d");

    ctx.fillStyle = "#F0FDF9";
    ctx.fillRect(0, 0, 480, 300);

    ctx.fillStyle = "#0B8A5F";
    ctx.fillRect(0, 0, 480, 54);

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 18px sans-serif";
    ctx.fillText("SAMPLE DRIVER LICENSE · " + sideLabel.toUpperCase(), 20, 34);

    if (sideLabel === "Front") {
      ctx.fillStyle = "#CBD5E1";
      ctx.fillRect(24, 78, 110, 140);
      ctx.fillStyle = "#64748B";
      ctx.beginPath();
      ctx.arc(79, 125, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(79, 198, 42, Math.PI, 0);
      ctx.fill();

      ctx.fillStyle = "#0F1B2D";
      ctx.font = "bold 20px sans-serif";
      ctx.fillText(nameText, 156, 108);
      ctx.font = "15px sans-serif";
      ctx.fillStyle = "#475569";
      ctx.fillText("ID NO: " + idNum, 156, 138);
      ctx.fillText("DOB: 04/18/1992 · CLASS C", 156, 166);
      ctx.fillText("EXP: 04/18/2029", 156, 194);
    } else {
      ctx.fillStyle = "#0F1B2D";
      ctx.fillRect(24, 80, 432, 42);
      ctx.fillStyle = "#475569";
      ctx.font = "14px monospace";
      for (var i = 0; i < 5; i++) {
        ctx.fillText("||| || |||| | ||| |||| || ||| |||| ||| ||||", 24, 154 + i * 22);
      }
    }

    return c.toDataURL("image/png");
  }

  function handleSelectedFile(side, file) {
    if (!file) return;
    var validTypes = ["image/jpeg", "image/png", "application/pdf"];
    var nameLower = (file.name || "").toLowerCase();
    var extOk = /\.(jpg|jpeg|png|pdf)$/.test(nameLower);
    var typeOk = validTypes.indexOf(file.type) !== -1 || extOk;

    if (!typeOk) {
      state[side] = null;
      ui.uploadErrors[side] = "Unsupported format. Please choose a JPG, PNG, or PDF file.";
      render();
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      state[side] = null;
      ui.uploadErrors[side] = "That file is over 10 MB. Try a smaller photo.";
      render();
      return;
    }

    ui.uploadErrors[side] = "";
    var isPdf = file.type === "application/pdf" || /\.pdf$/.test(nameLower);

    if (isPdf) {
      state[side] = { name: file.name, isPdf: true, dataUrl: "" };
      render();
      return;
    }

    var reader = new FileReader();
    reader.onload = function (ev) {
      state[side] = { name: file.name, isPdf: false, dataUrl: ev.target.result };
      render();
    };
    reader.onerror = function () {
      ui.uploadErrors[side] = "Could not read that file. Please try another.";
      render();
    };
    reader.readAsDataURL(file);
  }

  /* PROGRESS TRACKER RENDERERS */
  function getStepIndex() {
    if (state.view === "review") return 2;
    if (state.view === "verified" || state.view === "funded") return 3;
    return 1;
  }

  function renderDesktopTracker() {
    var cur = getStepIndex();
    var steps = [
      { label: "Application", sub: "Submitted" },
      { label: "Verify ID", sub: "Identity check" },
      { label: "Review", sub: "Account check" },
      { label: "Fund & trade", sub: "Add funds" }
    ];

    var html = '<div class="tracker-card" aria-label="Onboarding progress"><div class="tracker-steps">';
    for (var i = 0; i < steps.length; i++) {
      var st = i < cur ? "t-done" : (i === cur ? "t-current" : "t-future");
      if (state.view === "funded" && i === 3) st = "t-done";
      var icon = st === "t-done" ? "✓" : (i + 1);
      html += '<div class="t-step ' + st + '">' +
        '<div class="t-circle" aria-hidden="true">' + icon + '</div>' +
        '<div><span class="t-label">' + steps[i].label + '</span>' +
        '<span class="t-sub">' + steps[i].sub + '</span></div>' +
        '</div>';
      if (i < steps.length - 1) {
        html += '<div class="t-line ' + (i < cur ? "done" : "") + '" aria-hidden="true"></div>';
      }
    }
    html += '</div></div>';
    return html;
  }

  function renderMobileTracker() {
    var cur = getStepIndex();
    var labels = [
      "Step 1 of 4 · Application",
      "Step 2 of 4 · Verify ID",
      "Step 3 of 4 · Review",
      "Step 4 of 4 · Fund & trade"
    ];
    var segs = "";
    for (var i = 0; i < 4; i++) {
      var cls = i < cur ? "done" : (i === cur ? "current" : "");
      if (state.view === "funded" && i === 3) cls = "done";
      segs += '<div class="mob-seg ' + cls + '"></div>';
    }
    return '<div class="mob-progress" aria-label="Onboarding progress">' +
      '<div class="mob-segs">' + segs + '</div>' +
      '<div class="mob-prog-label">' + labels[cur] + '</div>' +
      '</div>';
  }

  /* SIDEBAR CARDS (DESKTOP) */
  function renderDesktopSidebar() {
    var isFunded = state.view === "funded";
    var isVerified = state.view === "verified";
    var upNextCard = isFunded
      ? '<div class="card"><span class="pill pill-green">● Funded</span><h3 style="margin-top:10px;">Account funded</h3><p class="lead" style="font-size:13.5px;">Your deposit of ' + formatMoney(state.amount) + ' is being processed.</p></div>'
      : isVerified
      ? '<div class="card" style="border-color:var(--green);"><span class="pill pill-green">● Unlocked</span><h3 style="margin-top:10px;">Fund your account</h3><p class="lead" style="font-size:13.5px;">Choose an amount and payment method on the left to start trading.</p></div>'
      : '<div class="card card-dimmed"><span style="font-size:12px;font-weight:700;color:var(--muted);">🔒 Up next: fund your account</span><h3 style="margin-top:8px;">Add funds to trade</h3><p class="lead" style="font-size:13.5px;">Unlocks automatically once your identity check is approved.</p></div>';

    return '<aside style="display:flex;flex-direction:column;gap:16px;">' +
      '<div class="card">' +
        '<h3>Stuck?</h3>' +
        '<p class="lead" style="font-size:13.5px;">Having trouble scanning or uploading your ID? You can switch between phone and desktop anytime, or reach our support team.</p>' +
        '<button type="button" class="link-btn" data-act="open-sheet" data-sheet="chat" style="margin-top:6px;">Chat with support</button>' +
      '</div>' +
      upNextCard +
    '</aside>';
  }

  /* VIEW 1: SCREEN 12 – ACTION REQUIRED */
  function viewActionDesktop() {
    var uploadRecommended = state.fails >= 2;
    var failBanner = uploadRecommended
      ? '<div class="banner banner-red" style="margin-bottom:16px;"><span>⚠️</span><div><strong>Camera scans had trouble reading your ID.</strong> We switched your recommended option to photo upload from this computer so you can finish without issues.</div></div>'
      : '';

    var scanCard = '<div class="opt-card ' + (!uploadRecommended ? 'recommended' : '') + '">' +
      '<div>' +
        (!uploadRecommended ? '<span class="pill pill-green" style="margin-bottom:10px;">Recommended · fastest</span>' : '<span class="pill" style="background:var(--bg);color:var(--muted);margin-bottom:10px;">Alternative option</span>') +
        '<h3>Scan your ID with your phone</h3>' +
        '<p class="lead" style="font-size:13.5px;">Point your phone camera at this QR code to capture your ID in seconds.</p>' +
        '<div class="qr-box" style="margin-top:12px;">' +
          '<canvas id="qr-canvas" width="96" height="96" aria-label="QR code to scan ID with phone"></canvas>' +
          '<div style="font-size:12.5px;color:var(--muted);line-height:1.4;">' +
            '<strong style="color:var(--ink);display:block;margin-bottom:3px;">Scan with phone camera</strong>' +
            'This page updates on its own when you\'re done' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;border-top:1px solid var(--border);padding-top:10px;">' +
        '<button type="button" class="link-btn" data-act="open-sheet" data-sheet="sms">Text me a link instead</button>' +
        '<button type="button" class="btn btn-secondary" style="font-size:12.5px;min-height:38px;padding:6px 12px;" data-act="sim-phone-scan">▶ Simulate phone scan</button>' +
      '</div>' +
    '</div>';

    var uploadCard = '<div class="opt-card ' + (uploadRecommended ? 'recommended' : '') + '">' +
      '<div>' +
        (uploadRecommended ? '<span class="pill pill-green" style="margin-bottom:10px;">Recommended now</span>' : '<span class="pill" style="background:var(--bg);color:var(--muted);margin-bottom:10px;">Computer upload</span>') +
        '<h3>Upload photos from this computer</h3>' +
        '<p class="lead" style="font-size:13.5px;">Upload clear photos or a PDF of the front and back of your valid government ID.</p>' +
        '<p style="font-size:13px;color:var(--muted);margin-top:10px;">No phone camera handy? This works just as well.</p>' +
      '</div>' +
      '<div style="padding-top:10px;">' +
        '<button type="button" class="btn ' + (uploadRecommended ? 'btn-primary' : 'btn-secondary') + '" style="width:100%;" data-go="upload">Upload photos</button>' +
      '</div>' +
    '</div>';

    var gridContent = uploadRecommended ? (uploadCard + scanCard) : (scanCard + uploadCard);

    return '<div style="margin-bottom:20px;">' +
        '<h1>Welcome, Alex</h1>' +
        '<p class="lead">Your application is in. One step left before you can fund and trade.</p>' +
      '</div>' +
      renderDesktopTracker() +
      '<div class="desk-grid">' +
        '<div class="card">' +
          failBanner +
          '<span class="pill pill-amber">● Action needed</span>' +
          '<h2 style="margin-top:10px;">Verify your identity</h2>' +
          '<p class="lead">US law requires us to confirm who you are before you can trade. Your details stay encrypted and are only used for verification.</p>' +
          '<div class="options-grid">' + gridContent + '</div>' +
          '<div class="needs-row">' +
            '<div class="need-tile"><strong>A valid photo ID</strong><span>Driver\'s license, state ID, or passport</span></div>' +
            '<div class="need-tile"><strong>Good light</strong><span>Avoid glare and dark shadows</span></div>' +
            '<div class="need-tile"><strong>A few minutes</strong><span>Progress saves automatically</span></div>' +
          '</div>' +
          '<div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);font-size:13px;color:var(--muted);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">' +
            '<span>🔒 Encrypted in transit and at rest.</span>' +
            '<button type="button" class="link-btn" style="min-height:36px;font-size:13px;" data-act="open-sheet" data-sheet="why">Why we ask for this</button>' +
          '</div>' +
        '</div>' +
        renderDesktopSidebar() +
      '</div>';
  }

  function viewActionMobile() {
    var uploadRecommended = state.fails >= 2;
    var failBanner = uploadRecommended
      ? '<div class="banner banner-red"><span>⚠️</span><div><strong>Camera scans had trouble reading your ID.</strong> Uploading a photo is now recommended.</div></div>'
      : '';

    var body = renderMobileTracker() +
      failBanner +
      '<div class="card">' +
        '<span class="pill pill-amber">● Action needed</span>' +
        '<h2 style="margin-top:8px;">Scan your ID</h2>' +
        '<p class="lead" style="font-size:13.5px;">US law requires us to confirm who you are before you can trade. Your details stay encrypted.</p>' +
        '<div class="id-illus" aria-hidden="true">' +
          '<div class="id-illus-top">' +
            '<span class="id-illus-badge">US PHOTO ID</span>' +
            '<span style="font-size:11px;color:var(--green);font-weight:700;">FRONT &amp; BACK</span>' +
          '</div>' +
          '<div class="id-illus-body">' +
            '<div class="id-illus-photo"></div>' +
            '<div class="id-illus-lines">' +
              '<span style="width:85%;"></span>' +
              '<span style="width:65%;"></span>' +
              '<span style="width:75%;"></span>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<ul class="checklist">' +
          '<li><span class="check-dot">✓</span><span>Valid driver\'s license, state ID, or passport</span></li>' +
          '<li><span class="check-dot">✓</span><span>Good lighting with all 4 corners visible</span></li>' +
          '<li><span class="check-dot">✓</span><span>Takes a few minutes · progress saves</span></li>' +
        '</ul>' +
        '<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);font-size:12px;color:var(--muted);">' +
          '🔒 Encrypted in transit and at rest. <button type="button" class="link-btn" style="font-size:12px;min-height:36px;" data-act="open-sheet" data-sheet="why">Why we ask for this</button>' +
        '</div>' +
      '</div>';

    var footer = uploadRecommended
      ? '<button type="button" class="btn btn-primary btn-full" data-go="upload">Upload a photo instead</button>' +
        '<button type="button" class="btn btn-ghost btn-full" data-go="camera">Try scanning again</button>'
      : '<button type="button" class="btn btn-primary btn-full" data-go="camera">Scan my ID now</button>' +
        '<button type="button" class="btn btn-ghost btn-full" data-go="upload">Upload a photo instead</button>';

    return { body: body, footer: footer };
  }

  /* VIEW 2: UPLOAD SCREEN */
  function renderDropZone(side, title) {
    var fileObj = state[side];
    var errMsg = ui.uploadErrors[side];
    var cls = "dropzone" + (fileObj ? " valid" : (errMsg ? " invalid" : ""));

    var inner = "";
    if (fileObj) {
      inner = (fileObj.isPdf
        ? '<div style="font-size:34px;" aria-hidden="true">📄</div>'
        : '<img class="thumb-img" src="' + fileObj.dataUrl + '" alt="' + esc(title) + ' preview">') +
        '<div style="font-size:13px;font-weight:700;color:var(--green);">✓ ' + esc(fileObj.name) + '</div>' +
        '<button type="button" class="btn btn-secondary" style="min-height:36px;padding:4px 12px;font-size:12.5px;" data-act="remove-file" data-side="' + side + '">✕ Remove</button>';
    } else {
      inner = '<div style="font-size:24px;" aria-hidden="true">🪪</div>' +
        '<div style="font-weight:700;font-size:14px;">' + esc(title) + '</div>' +
        '<div style="font-size:12.5px;color:var(--muted);">Click or drag file here · JPG, PNG or PDF (max 10 MB)</div>' +
        (errMsg ? '<div style="font-size:12.5px;font-weight:650;color:var(--red);margin-top:4px;">' + esc(errMsg) + '</div>' : '');
    }

    return '<div class="' + cls + '" role="button" tabindex="0" aria-label="' + esc(title) + '" data-act="pick-file" data-side="' + side + '">' + inner + '</div>';
  }

  function renderUploadCore(isMobile) {
    var ready = Boolean(state.front && state.back);
    return '<div class="card">' +
      '<button type="button" class="btn btn-ghost" style="padding-left:0;margin-bottom:6px;" data-go="action">← Back</button>' +
      '<h2>Upload photos of your ID</h2>' +
      '<p class="lead" style="font-size:13.5px;">Make sure all four corners are clear and text is easy to read.</p>' +
      '<div class="drop-grid ' + (isMobile ? 'stacked' : '') + '">' +
        renderDropZone("front", "Front of ID") +
        renderDropZone("back", "Back of ID") +
      '</div>' +
      '<div style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">' +
        '<button type="button" class="link-btn" data-act="use-samples">Use sample images (demo)</button>' +
        '<span style="font-size:12px;color:var(--muted);">JPG, PNG, or PDF · up to 10 MB each</span>' +
      '</div>' +
      (!isMobile ? '<div style="margin-top:18px;"><button type="button" class="btn btn-primary" style="min-width:200px;" data-act="submit-upload" ' + (!ready ? 'disabled' : '') + '>Submit for review</button></div>' : '') +
    '</div>';
  }

  function viewUploadDesktop() {
    return renderDesktopTracker() +
      '<div class="desk-grid">' +
        renderUploadCore(false) +
        renderDesktopSidebar() +
      '</div>';
  }

  function viewUploadMobile() {
    var ready = Boolean(state.front && state.back);
    return {
      body: renderMobileTracker() + renderUploadCore(true),
      footer: '<button type="button" class="btn btn-primary btn-full" data-act="submit-upload" ' + (!ready ? 'disabled' : '') + '>Submit for review</button>'
    };
  }

  /* VIEW 3: CAMERA (MOBILE ONLY) */
  function viewCameraOverlay() {
    var isFront = state.cam.side === "front";
    var stepText = isFront ? "Step 1 of 2 · Front" : "Step 2 of 2 · Back";
    var hintText = isFront ? "Fit the front of your ID inside the frame" : "Now flip to the back of your ID";
    var videoEl = ui.useRealCam ? '<video id="cam-video-el" class="cam-video" autoplay playsinline muted></video>' : '';

    return '<div class="cam-layer" role="dialog" aria-label="ID Camera Scanner">' +
      videoEl +
      '<div class="cam-top">' +
        '<button type="button" class="cam-icon-btn" aria-label="Close camera" data-go="action">✕</button>' +
        '<span style="font-weight:700;font-size:14px;">' + stepText + '</span>' +
        '<button type="button" class="cam-icon-btn" aria-label="Toggle flash" aria-pressed="' + (state.cam.flash ? 'true' : 'false') + '" data-act="toggle-flash">⚡</button>' +
      '</div>' +
      '<div class="cam-mid">' +
        '<div class="cam-cutout ' + (state.cam.locked ? 'locked' : '') + '">' +
          (!state.cam.locked ? '<div class="cam-scanline"></div>' : '') +
          (state.cam.locked ? '<div class="cam-status-badge">Hold still… got it</div>' : '') +
        '</div>' +
        '<p style="font-size:14px;font-weight:600;text-align:center;max-width:280px;">' + hintText + '</p>' +
      '</div>' +
      '<div class="cam-bottom">' +
        '<button type="button" class="shutter-btn" aria-label="Capture photo" data-act="shutter" ' + (state.cam.locked ? 'disabled' : '') + '></button>' +
        '<button type="button" class="link-btn" style="color:#E2E8F0;" data-go="upload">Upload a photo instead</button>' +
      '</div>' +
    '</div>';
  }

  /* VIEW 4: PROCESSING */
  function renderProcessingCore() {
    var items = [
      "Checking image quality",
      "Reading your ID",
      "Matching your application details"
    ];
    var listHtml = '<ul class="proc-list">';
    for (var i = 0; i < items.length; i++) {
      var done = ui.procStep > i;
      var active = ui.procStep === i;
      var icon = done
        ? '<span class="check-dot" aria-hidden="true">✓</span>'
        : (active ? '<span class="mini-spin" aria-hidden="true"></span>' : '<span style="width:18px;height:18px;border-radius:50%;border:2px solid #CBD5E1;display:inline-block;"></span>');
      listHtml += '<li class="proc-item ' + (done ? 'done' : '') + '">' + icon + '<span>' + items[i] + '</span></li>';
    }
    listHtml += '</ul>';

    return '<div class="card" style="text-align:center;padding:34px 24px;">' +
      '<div class="spinner" aria-hidden="true"></div>' +
      '<h2>Checking your ID</h2>' +
      '<p class="lead">This usually takes a few seconds.</p>' +
      listHtml +
    '</div>';
  }

  function viewProcessingDesktop() {
    return renderDesktopTracker() +
      '<div class="desk-grid">' +
        renderProcessingCore() +
        renderDesktopSidebar() +
      '</div>';
  }

  function viewProcessingMobile() {
    return {
      body: renderMobileTracker() + renderProcessingCore(),
      footer: ""
    };
  }

  /* VIEW 5: FAILURE HANDLING */
  function renderFailedCore(isMobile) {
    var secondFail = state.fails >= 2;
    var title = secondFail ? "Let's try a photo upload" : "We couldn't read your ID";
    var bodyCopy = secondFail
      ? "Automatic scans had trouble capturing your ID clearly. Uploading photos works reliably and lets you preview both sides before submitting."
      : "Here are a few quick tips to help the scanner capture a crisp image:";

    var actions = secondFail
      ? '<button type="button" class="btn btn-primary ' + (isMobile ? 'btn-full' : '') + '" data-go="upload">Upload a photo instead</button>' +
        '<button type="button" class="btn btn-secondary ' + (isMobile ? 'btn-full' : '') + '" data-act="open-sheet" data-sheet="chat">Chat with support</button>'
      : '<button type="button" class="btn btn-primary ' + (isMobile ? 'btn-full' : '') + '" data-go="' + (isMobile ? 'camera' : 'action') + '">Try scanning again</button>' +
        '<button type="button" class="btn btn-secondary ' + (isMobile ? 'btn-full' : '') + '" data-go="upload">Upload a photo instead</button>';

    return '<div class="card">' +
      '<span class="pill pill-red">● Scan didn\'t go through</span>' +
      '<h2 style="margin-top:10px;">' + title + '</h2>' +
      '<p class="lead" style="font-size:14px;">' + bodyCopy + '</p>' +
      '<ul class="checklist" style="margin:16px 0 20px;">' +
        '<li><span class="check-dot">•</span><span>Place your ID on a dark, flat surface</span></li>' +
        '<li><span class="check-dot">•</span><span>Move away from direct overhead light or glare</span></li>' +
        '<li><span class="check-dot">•</span><span>Make sure all four corners fit inside the frame</span></li>' +
      '</ul>' +
      (!isMobile ? '<div style="display:flex;flex-wrap:wrap;gap:10px;">' + actions + '</div>' : '') +
    '</div>';
  }

  function viewFailedDesktop() {
    return renderDesktopTracker() +
      '<div class="desk-grid">' +
        renderFailedCore(false) +
        renderDesktopSidebar() +
      '</div>';
  }

  function viewFailedMobile() {
    var secondFail = state.fails >= 2;
    var footer = secondFail
      ? '<button type="button" class="btn btn-primary btn-full" data-go="upload">Upload a photo instead</button>' +
        '<button type="button" class="btn btn-ghost btn-full" data-act="open-sheet" data-sheet="chat">Chat with support</button>'
      : '<button type="button" class="btn btn-primary btn-full" data-go="camera">Try scanning again</button>' +
        '<button type="button" class="btn btn-ghost btn-full" data-go="upload">Upload a photo instead</button>';
    return {
      body: renderMobileTracker() + renderFailedCore(true),
      footer: footer
    };
  }

  /* VIEW 6: SCREEN 13 – UNDER REVIEW */
  function renderReviewCore(isMobile) {
    return '<div class="card">' +
      '<span class="pill pill-blue">● Under review</span>' +
      '<h2 style="margin-top:10px;">Thanks, Alex. We\'re checking your ID</h2>' +
      '<p class="lead">We\'ll email you as soon as you\'re approved. You can close this page in the meantime.</p>' +
      '<div class="banner banner-green" style="margin-top:16px;">' +
        '<span>✓</span>' +
        '<div><strong>ID received:</strong> ' + esc(ui.sourceLabel) + '</div>' +
      '</div>' +
      '<div style="margin-top:20px;">' +
        '<h3>While you wait</h3>' +
        '<ul class="checklist" style="margin-top:10px;">' +
          '<li><span class="check-dot">✓</span><span>Explore the practice account with virtual funds</span></li>' +
          '<li><span class="check-dot">✓</span><span>Build your custom currency and market watchlist</span></li>' +
          '<li><span class="check-dot">✓</span><span>Read the OANDA US getting-started guide</span></li>' +
        '</ul>' +
      '</div>' +
      (!isMobile
        ? '<div style="margin-top:22px;display:flex;flex-wrap:wrap;gap:12px;">' +
            '<button type="button" class="btn btn-secondary" data-act="open-practice">Open practice account</button>' +
            '<button type="button" class="btn btn-primary" data-go="verified">▶ Simulate approval (demo)</button>' +
          '</div>'
        : '') +
    '</div>';
  }

  function viewReviewDesktop() {
    return renderDesktopTracker() +
      '<div class="desk-grid">' +
        renderReviewCore(false) +
        renderDesktopSidebar() +
      '</div>';
  }

  function viewReviewMobile() {
    return {
      body: renderMobileTracker() + renderReviewCore(true),
      footer: '<button type="button" class="btn btn-primary btn-full" data-go="verified">▶ Simulate approval (demo)</button>' +
              '<button type="button" class="btn btn-ghost btn-full" data-act="open-practice">Open practice account</button>'
    };
  }

  /* VIEW 7: SCREEN 14 – VERIFIED, READY TO FUND */
  function renderVerifiedCore(isMobile) {
    var presets = [100, 500, 1000, 5000];
    var chipsHtml = '<div class="chips-row">';
    for (var i = 0; i < presets.length; i++) {
      var val = presets[i];
      var sel = Number(state.amount) === val;
      chipsHtml += '<button type="button" class="amt-chip ' + (sel ? 'selected' : '') + '" data-act="set-amount" data-val="' + val + '">' + formatMoney(val) + '</button>';
    }
    chipsHtml += '</div>';

    var methodKeys = ["ach", "wire", "debit"];
    var methodsHtml = '<div class="method-list" role="radiogroup" aria-label="Payment method">';
    for (var j = 0; j < methodKeys.length; j++) {
      var m = METHODS[methodKeys[j]];
      var mSel = state.method === m.id;
      methodsHtml += '<div class="method-card ' + (mSel ? 'selected' : '') + '" role="radio" tabindex="0" aria-checked="' + (mSel ? 'true' : 'false') + '" data-act="set-method" data-val="' + m.id + '">' +
        '<span class="method-radio" aria-hidden="true"></span>' +
        '<div>' +
          '<div style="font-weight:700;font-size:14px;">' + esc(m.name) + '</div>' +
          '<div style="font-size:12.5px;color:var(--muted);">' + esc(m.desc) + '</div>' +
        '</div>' +
      '</div>';
    }
    methodsHtml += '</div>';

    var btnLabel = state.amount > 0 ? ("Add " + formatMoney(state.amount)) : "Add funds";

    return '<div class="card">' +
      '<span class="pill pill-green">● Verified</span>' +
      '<h2 style="margin-top:10px;">You\'re approved, Alex. Add funds to start trading.</h2>' +
      '<div style="margin-top:18px;">' +
        '<label style="font-size:13.5px;font-weight:700;display:block;">Choose deposit amount (USD)</label>' +
        chipsHtml +
        '<div style="margin-top:12px;">' +
          '<label for="other-amt-input" style="font-size:12.5px;font-weight:600;color:var(--muted);display:block;margin-bottom:5px;">Other amount ($)</label>' +
          '<input id="other-amt-input" class="input-field" type="number" min="1" step="any" inputmode="decimal" placeholder="Enter amount" value="' + esc(state.amountRaw) + '">' +
        '</div>' +
      '</div>' +
      '<div style="margin-top:18px;">' +
        '<div style="font-size:13.5px;font-weight:700;">Payment method</div>' +
        methodsHtml +
        '<p style="font-size:12px;color:var(--muted);margin-top:8px;">Note: Payment timings and fees shown above are placeholders for prototype demonstration.</p>' +
      '</div>' +
      (!isMobile
        ? '<div style="margin-top:20px;">' +
            '<button type="button" id="desk-add-btn" class="btn btn-primary" style="min-width:210px;" data-act="open-confirm">' + esc(btnLabel) + '</button>' +
          '</div>'
        : '') +
    '</div>';
  }

  function viewVerifiedDesktop() {
    return renderDesktopTracker() +
      '<div class="desk-grid">' +
        renderVerifiedCore(false) +
        renderDesktopSidebar() +
      '</div>';
  }

  function viewVerifiedMobile() {
    var btnLabel = state.amount > 0 ? ("Add " + formatMoney(state.amount)) : "Add funds";
    return {
      body: renderMobileTracker() + renderVerifiedCore(true),
      footer: '<button type="button" id="mob-add-btn" class="btn btn-primary btn-full" data-act="open-confirm">' + esc(btnLabel) + '</button>'
    };
  }

  /* VIEW 8: FUNDED SUCCESS */
  function renderFundedCore(isMobile) {
    var m = METHODS[state.method] || METHODS.ach;
    return '<div class="card" style="text-align:center;padding:32px 22px;">' +
      '<div style="font-size:44px;line-height:1;" aria-hidden="true">🎉</div>' +
      '<h2 style="margin-top:12px;">You\'re ready to trade</h2>' +
      '<p class="lead" style="max-width:420px;margin:8px auto 0;">' + formatMoney(state.amount) + ' is on its way via ' + esc(m.short) + '. We\'ll notify you when it arrives.</p>' +
      (!isMobile
        ? '<div style="margin-top:24px;display:flex;justify-content:center;flex-wrap:wrap;gap:12px;">' +
            '<button type="button" class="btn btn-primary" data-act="open-platform">Open the trading platform</button>' +
            '<button type="button" class="btn btn-secondary" data-act="restart">Restart prototype</button>' +
          '</div>'
        : '') +
    '</div>';
  }

  function viewFundedDesktop() {
    return renderDesktopTracker() +
      '<div class="desk-grid">' +
        renderFundedCore(false) +
        renderDesktopSidebar() +
      '</div>';
  }

  function viewFundedMobile() {
    return {
      body: renderMobileTracker() + renderFundedCore(true),
      footer: '<button type="button" class="btn btn-primary btn-full" data-act="open-platform">Open the trading platform</button>' +
              '<button type="button" class="btn btn-ghost btn-full" data-act="restart">Restart prototype</button>'
    };
  }

  /* DIALOGS & IN-PHONE SHEET */
  function renderOverlayDialog() {
    if (!state.sheet) return "";
    var isMobile = state.dev === "mobile";
    var inner = "";

    if (state.sheet === "confirm") {
      var m = METHODS[state.method] || METHODS.ach;
      inner = '<div role="dialog" aria-modal="true" aria-labelledby="dlg-title">' +
        (isMobile ? '<div class="grab-handle"></div>' : '') +
        '<h3 id="dlg-title" style="font-size:18px;">Confirm deposit</h3>' +
        '<div style="font-size:36px;font-weight:800;letter-spacing:-0.02em;margin-top:8px;color:var(--ink);">' + formatMoney(state.amount) + '</div>' +
        '<div class="detail-rows">' +
          '<div class="detail-row"><span>Method</span><span>' + esc(m.name) + '</span></div>' +
          '<div class="detail-row"><span>Arrives</span><span>' + esc(m.arrives) + '</span></div>' +
          '<div class="detail-row"><span>Fee</span><span>' + esc(m.fee) + '</span></div>' +
          '<div class="detail-row"><span>To</span><span>OANDA live account</span></div>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:8px;">' +
          '<button type="button" id="btn-confirm-deposit" class="btn btn-primary btn-full" data-act="confirm-deposit">Confirm deposit</button>' +
          '<button type="button" class="btn btn-ghost btn-full" data-act="close-sheet">Cancel</button>' +
        '</div>' +
      '</div>';

      if (isMobile) {
        return '<div class="phone-scrim" data-act="scrim-close">' +
          '<div class="bottom-sheet" data-stop="1">' + inner + '</div>' +
        '</div>';
      }
      return '<div class="scrim" data-act="scrim-close">' +
        '<div class="modal-box" data-stop="1">' + inner + '</div>' +
      '</div>';
    }

    if (state.sheet === "sms") {
      inner = '<div role="dialog" aria-modal="true" aria-labelledby="dlg-sms-title">' +
        '<h3 id="dlg-sms-title">Text me a verification link</h3>' +
        '<p class="lead" style="font-size:13.5px;margin-bottom:14px;">Enter your 10-digit US mobile number and we\'ll send a one-tap link to scan your ID.</p>' +
        '<label for="sms-phone-input" style="font-size:13px;font-weight:650;display:block;margin-bottom:6px;">US mobile number</label>' +
        '<input id="sms-phone-input" class="input-field ' + (ui.smsError ? 'error' : '') + '" type="tel" inputmode="tel" placeholder="(555) 234-5678" value="' + esc(ui.smsValue) + '">' +
        (ui.smsError ? '<p style="color:var(--red);font-size:12.5px;font-weight:600;margin-top:6px;">' + esc(ui.smsError) + '</p>' : '') +
        '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px;">' +
          '<button type="button" class="btn btn-secondary" data-act="close-sheet">Cancel</button>' +
          '<button type="button" class="btn btn-primary" data-act="send-sms">Send link</button>' +
        '</div>' +
      '</div>';
    } else if (state.sheet === "why") {
      inner = '<div role="dialog" aria-modal="true" aria-labelledby="dlg-why-title">' +
        '<span class="pill pill-blue" style="margin-bottom:8px;">Confirm wording with legal</span>' +
        '<h3 id="dlg-why-title">Why we ask for your ID</h3>' +
        '<p class="lead" style="font-size:13.5px;margin-top:8px;">Federal financial regulations require regulated US brokers to verify the identity of every customer before opening a live trading account (Know Your Customer / Customer Identification Program rules).</p>' +
        '<p class="lead" style="font-size:13.5px;margin-top:10px;">Your photos are encrypted during upload and storage, and are used strictly to verify your identity and protect your account.</p>' +
        '<div style="display:flex;justify-content:flex-end;margin-top:18px;">' +
          '<button type="button" class="btn btn-primary" data-act="close-sheet">Got it</button>' +
        '</div>' +
      '</div>';
    } else if (state.sheet === "chat") {
      inner = '<div role="dialog" aria-modal="true" aria-labelledby="dlg-chat-title">' +
        '<span class="pill pill-amber" style="margin-bottom:8px;">Prototype placeholder</span>' +
        '<h3 id="dlg-chat-title">Chat with support</h3>' +
        '<p class="lead" style="font-size:13.5px;margin-top:8px;">Live agent chat is not connected in this prototype. In production, this opens OANDA US onboarding support with Alex\'s application context pre-loaded.</p>' +
        '<div style="display:flex;justify-content:flex-end;margin-top:18px;">' +
          '<button type="button" class="btn btn-primary" data-act="close-sheet">Close</button>' +
        '</div>' +
      '</div>';
    }

    if (isMobile) {
      return '<div class="phone-scrim center" data-act="scrim-close">' +
        '<div class="modal-box" data-stop="1">' + inner + '</div>' +
      '</div>';
    }
    return '<div class="scrim" data-act="scrim-close">' +
      '<div class="modal-box" data-stop="1">' + inner + '</div>' +
    '</div>';
  }

  /* MAIN RENDER */
  function render() {
    var btnD = document.getElementById("btn-dev-desktop");
    var btnM = document.getElementById("btn-dev-mobile");
    if (btnD) btnD.setAttribute("aria-pressed", state.dev === "desktop" ? "true" : "false");
    if (btnM) btnM.setAttribute("aria-pressed", state.dev === "mobile" ? "true" : "false");

    var crumb = document.getElementById("proto-crumb");
    if (crumb) {
      var devLabel = state.dev === "desktop" ? "Desktop" : "Mobile";
      crumb.textContent = (VIEW_LABELS[state.view] || "12 · Action required") + " · " + devLabel;
    }

    var stage = document.getElementById("stage");
    if (!stage) return;

    if (state.dev === "desktop") {
      var content = "";
      if (state.view === "action") content = viewActionDesktop();
      else if (state.view === "upload") content = viewUploadDesktop();
      else if (state.view === "processing") content = viewProcessingDesktop();
      else if (state.view === "failed") content = viewFailedDesktop();
      else if (state.view === "review") content = viewReviewDesktop();
      else if (state.view === "verified") content = viewVerifiedDesktop();
      else if (state.view === "funded") content = viewFundedDesktop();

      stage.innerHTML =
        '<div class="desktop-frame">' +
          '<div class="browser-chrome">' +
            '<div class="browser-dots"><span></span><span></span><span></span></div>' +
            '<div class="browser-url">hub.oanda.com/us/onboarding</div>' +
          '</div>' +
          '<nav class="desk-nav" aria-label="Application header">' +
            '<div class="wordmark">OAN<span class="green-d">D</span>A <span class="wordmark-sub">HUB</span></div>' +
            '<div class="desk-nav-right">' +
              '<button type="button" class="link-btn" data-act="open-sheet" data-sheet="chat">Need help? Chat with us</button>' +
              '<div class="avatar-circle" aria-label="Account Alex">A</div>' +
            '</div>' +
          '</nav>' +
          '<div class="desk-main">' + content + '</div>' +
        '</div>' +
        renderOverlayDialog();

      if (state.view === "action") {
        drawQrCode();
      }
    } else {
      var mobView = { body: "", footer: "" };
      if (state.view === "action") mobView = viewActionMobile();
      else if (state.view === "upload") mobView = viewUploadMobile();
      else if (state.view === "processing") mobView = viewProcessingMobile();
      else if (state.view === "failed") mobView = viewFailedMobile();
      else if (state.view === "review") mobView = viewReviewMobile();
      else if (state.view === "verified") mobView = viewVerifiedMobile();
      else if (state.view === "funded") mobView = viewFundedMobile();

      var camHtml = state.view === "camera" ? viewCameraOverlay() : "";
      var footerHtml = mobView.footer ? '<div class="mob-footer">' + mobView.footer + '</div>' : '';

      stage.innerHTML =
        '<div class="phone-shell">' +
          '<div class="phone-screen">' +
            '<div class="status-bar">' +
              '<span>9:41</span>' +
              '<div class="dynamic-island" aria-hidden="true"></div>' +
              '<div class="status-icons" aria-hidden="true"><span>5G</span><span>100%</span></div>' +
            '</div>' +
            '<nav class="mob-nav" aria-label="Mobile header">' +
              '<div class="wordmark" style="font-size:18px;">OAN<span class="green-d">D</span>A <span class="wordmark-sub">HUB</span></div>' +
              '<button type="button" class="link-btn" style="min-height:36px;font-size:13px;" data-act="open-sheet" data-sheet="chat">Help</button>' +
            '</nav>' +
            '<div class="mob-body">' + mobView.body + '</div>' +
            footerHtml +
            '<div class="home-indicator-wrap"><div class="home-indicator"></div></div>' +
            camHtml +
            renderOverlayDialog() +
          '</div>' +
        '</div>';
    }

    renderToastOnly();

    if (state.sheet === "confirm") {
      var confirmBtn = document.getElementById("btn-confirm-deposit");
      if (confirmBtn) confirmBtn.focus();
    } else if (state.sheet === "sms") {
      var smsInp = document.getElementById("sms-phone-input");
      if (smsInp) smsInp.focus();
    }
  }

  /* EVENT DELEGATION */
  document.addEventListener("click", function (e) {
    var scrimEl = closestEl(e.target, "[data-act='scrim-close']");
    var insideDialog = closestEl(e.target, "[data-stop='1']");
    if (scrimEl && !insideDialog) {
      state.sheet = null;
      render();
      return;
    }

    var goEl = closestEl(e.target, "[data-go]");
    if (goEl) {
      var targetView = goEl.getAttribute("data-go");
      if (targetView) goTo(targetView);
      return;
    }

    var actEl = closestEl(e.target, "[data-act]");
    if (!actEl) return;
    var act = actEl.getAttribute("data-act");

    if (act === "set-dev") {
      var newDev = actEl.getAttribute("data-val");
      if (newDev && newDev !== state.dev) {
        if (state.view === "camera" && newDev === "desktop") {
          stopCameraStream();
          state.view = "action";
        }
        state.sheet = null;
        state.dev = newDev;
        render();
      }
    } else if (act === "restart") {
      restartAll();
    } else if (act === "sim-phone-scan") {
      ui.sourceLabel = "from your phone scan";
      showToast("Phone scan finished. This page updated on its own");
      goTo("processing");
    } else if (act === "open-sheet") {
      state.sheet = actEl.getAttribute("data-sheet");
      ui.smsError = "";
      render();
    } else if (act === "close-sheet") {
      state.sheet = null;
      render();
    } else if (act === "send-sms") {
      var digits = (ui.smsValue || "").replace(/\D/g, "");
      if (digits.length === 11 && digits.charAt(0) === "1") {
        digits = digits.slice(1);
      }
      if (digits.length !== 10) {
        ui.smsError = "Please enter a valid 10-digit US phone number.";
        render();
        return;
      }
      var last4 = digits.slice(-4);
      state.sheet = null;
      ui.smsValue = "";
      ui.smsError = "";
      render();
      showToast("Link sent to •••" + last4);
    } else if (act === "pick-file") {
      if (closestEl(e.target, "[data-act='remove-file']")) return;
      ui.uploadTarget = actEl.getAttribute("data-side") || "front";
      var inp = document.getElementById("hidden-file-input");
      if (inp) {
        inp.value = "";
        inp.click();
      }
    } else if (act === "remove-file") {
      var rSide = actEl.getAttribute("data-side");
      if (rSide) {
        state[rSide] = null;
        ui.uploadErrors[rSide] = "";
        render();
      }
    } else if (act === "use-samples") {
      state.front = {
        name: "alex_license_front.png",
        isPdf: false,
        dataUrl: generateSampleIdDataUrl("Front", "ALEX MORGAN", "D948-2019-8821")
      };
      state.back = {
        name: "alex_license_back.png",
        isPdf: false,
        dataUrl: generateSampleIdDataUrl("Back", "ALEX MORGAN", "D948-2019-8821")
      };
      ui.uploadErrors = { front: "", back: "" };
      render();
    } else if (act === "submit-upload") {
      if (!state.front || !state.back) return;
      ui.sourceLabel = state.front.name + ", " + state.back.name;
      goTo("processing");
    } else if (act === "toggle-flash") {
      state.cam.flash = !state.cam.flash;
      render();
      showToast(state.cam.flash ? "Flash on" : "Flash off");
    } else if (act === "shutter") {
      if (state.cam.locked) return;
      state.cam.locked = true;
      render();
      var capturedSide = state.cam.side;
      addTimer(function () {
        if (state.view !== "camera") return;
        if (capturedSide === "front") {
          state.cam.side = "back";
          state.cam.locked = false;
          render();
          showToast("Front captured ✓");
        } else {
          ui.sourceLabel = "from your phone scan";
          showToast("Back captured ✓");
          goTo("processing");
        }
      }, 700);
    } else if (act === "open-practice") {
      showToast("Practice account opens in a new tab (demo)");
    } else if (act === "set-amount") {
      var amt = Number(actEl.getAttribute("data-val")) || 0;
      state.amount = amt;
      state.amountRaw = String(amt);
      render();
    } else if (act === "set-method") {
      state.method = actEl.getAttribute("data-val") || "ach";
      render();
    } else if (act === "open-confirm") {
      if (!state.amount || state.amount <= 0) {
        showToast("Enter a deposit amount greater than $0");
        var amtInput = document.getElementById("other-amt-input");
        if (amtInput) amtInput.focus();
        return;
      }
      state.sheet = "confirm";
      render();
    } else if (act === "confirm-deposit") {
      goTo("funded");
    } else if (act === "open-platform") {
      showToast("Launching OANDA trading platform (demo)");
    }
  });

  document.addEventListener("change", function (e) {
    if (e.target && e.target.id === "chk-fail") {
      ui.simFail = Boolean(e.target.checked);
    } else if (e.target && e.target.id === "chk-cam") {
      ui.useRealCam = Boolean(e.target.checked);
      if (state.view === "camera") {
        stopCameraStream();
        render();
        initCameraIfNeeded();
      }
    } else if (e.target && e.target.id === "hidden-file-input") {
      var f = e.target.files && e.target.files[0];
      handleSelectedFile(ui.uploadTarget, f);
    }
  });

  document.addEventListener("input", function (e) {
    if (e.target && e.target.id === "other-amt-input") {
      state.amountRaw = e.target.value;
      var parsed = parseFloat(e.target.value);
      state.amount = (!isNaN(parsed) && parsed > 0) ? parsed : 0;

      var label = state.amount > 0 ? ("Add " + formatMoney(state.amount)) : "Add funds";
      var deskBtn = document.getElementById("desk-add-btn");
      var mobBtn = document.getElementById("mob-add-btn");
      if (deskBtn) deskBtn.textContent = label;
      if (mobBtn) mobBtn.textContent = label;

      var chips = document.querySelectorAll(".amt-chip");
      for (var i = 0; i < chips.length; i++) {
        var cVal = Number(chips[i].getAttribute("data-val"));
        if (cVal === state.amount) chips[i].classList.add("selected");
        else chips[i].classList.remove("selected");
      }
    } else if (e.target && e.target.id === "sms-phone-input") {
      ui.smsValue = e.target.value;
      if (ui.smsError) {
        ui.smsError = "";
      }
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (state.sheet) {
        state.sheet = null;
        render();
        return;
      }
      if (state.view === "camera") {
        goTo("action");
        return;
      }
    }

    if (e.key === "Enter" || e.key === " ") {
      var dz = closestEl(e.target, ".dropzone");
      if (dz && !closestEl(e.target, "button")) {
        e.preventDefault();
        ui.uploadTarget = dz.getAttribute("data-side") || "front";
        var inp = document.getElementById("hidden-file-input");
        if (inp) {
          inp.value = "";
          inp.click();
        }
        return;
      }
      var rad = closestEl(e.target, "[role='radio']");
      if (rad) {
        e.preventDefault();
        state.method = rad.getAttribute("data-val") || "ach";
        render();
      }
    }
  });

  document.addEventListener("dragover", function (e) {
    var dz = closestEl(e.target, ".dropzone");
    if (dz) {
      e.preventDefault();
      dz.classList.add("dragover");
    }
  });

  document.addEventListener("dragleave", function (e) {
    var dz = closestEl(e.target, ".dropzone");
    if (dz) {
      dz.classList.remove("dragover");
    }
  });

  document.addEventListener("drop", function (e) {
    var dz = closestEl(e.target, ".dropzone");
    if (dz) {
      e.preventDefault();
      dz.classList.remove("dragover");
      var side = dz.getAttribute("data-side") || "front";
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      handleSelectedFile(side, file);
    }
  });

  render();
})();

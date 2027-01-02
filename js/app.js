/* Fill these values from Firebase Console > Project settings > Your apps. */
const API_URL =
  "https://script.google.com/macros/s/AKfycbzDfnWUxorehz6lQ46HGYedQAkBFQGffsZUbWkdYDpJBUM77v0nsYBbnGV3IVcJUbJgxw/exec";
let FIREBASE_CONFIG = null; // يُحمَّل من الخادم
let auth,
  db,
  currentUser = null,
  idToken = null,
  profile = null,
  currentRoom = null,
  isActivating = false,
  sessionLoadPromise = null;
let livekitRoom = null,
  boardRef = null,
  roomRef = null,
  writersRef = null,
  permissionRef = null;
let boardCanvas,
  ctx,
  drawing = false,
  lastPoint = null,
  strokeBuffer = [],
  strokeStyle = null,
  lastStrokeFlush = 0;
let studentMicApproved = false,
  reconnectingAudio = false;
let tool = "pen",
  canWrite = false,
  isTeacher = false,
  boardScale = { x: 1, y: 1 };

/* متغيرات مزامنة السبورة */
let boardEventsCache = [];
let boardEventKeys = new Set();
let boardChildAdded = null;
let boardResizeHandler = null;
let boardObserver = null;
let boardCssWidth = 1;
let boardCssHeight = 1;

const $ = (id) => document.getElementById(id);
const call = (name, ...args) =>
  fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ fn: name, args: args }),
  })
    .then((r) => r.json())
    .then((r) => {
      if (!r.ok) throw new Error(r.error || "خطأ غير معروف");
      return r.result;
    });

function show(id) {
  ["loginView", "dashboardView", "classroomView"].forEach((x) =>
    $(x).classList.toggle("hidden", x !== id),
  );
}

function msg(id, text, error = true) {
  $(id).textContent = text || "";
  $(id).style.color = error ? "#c34444" : "#147a48";
}

function setBadge(t, ok = false) {
  $("connectionBadge").textContent = t;
  $("connectionBadge").style.background = ok ? "#eaf6ef" : "#f0f2f1";
  $("connectionBadge").style.color = ok ? "#147a48" : "#718078";
}

function initFirebase() {
  if (!FIREBASE_CONFIG || !FIREBASE_CONFIG.apiKey)
    throw new Error("إعدادات Firebase غير متوفرة من الخادم.");

  if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
  auth = firebase.auth();
  db = firebase.database();
}

window.addEventListener("load", async () => {
  $("year").textContent = new Date().getFullYear();

  try {
    FIREBASE_CONFIG = await withTimeout(
      call("getClientConfig"),
      15000,
      "تعذر تحميل إعدادات النظام من الخادم.",
    );
    initFirebase();
    setBadge("تم الإتصال بالخادم", true);

    auth.onAuthStateChanged(async (u) => {
      if (u) {
        currentUser = u;
        if (!isActivating) await refreshSession();
      } else {
        currentUser = null;
        idToken = null;
        profile = null;
        show("loginView");
      }
    });
  } catch (e) {
    msg("loginMessage", e.message);
  }

  bindEvents();
});

function bindEvents() {
  $("loginForm").addEventListener("submit", login);
  $("activateForm").addEventListener("submit", activateAccount);
  $("showActivateBtn").onclick = () =>
    $("activateForm").classList.toggle("hidden");
  $("logoutBtn").onclick = () => auth.signOut();

  const signOutActivation = $("signOutActivation");
  if (signOutActivation) signOutActivation.onclick = () => auth.signOut();

  $("inviteForm").addEventListener("submit", createInvite);
  $("roomForm").addEventListener("submit", createClass);
  $("joinForm").addEventListener("submit", joinClass);
  $("leaveBtn").onclick = leaveClass;
  $("endRoomBtn").onclick = endCurrentRoom;
  $("micBtn").onclick = toggleMic;
  $("requestSpeakBtn").onclick = requestSpeak;
  $("clearBoard").onclick = clearBoard;
  $("unlockAudioBtn").onclick = unlockAudio;
  $("scheduleForm").addEventListener("submit", createScheduleEntry);
  $("refreshRoomsBtn").onclick = loadAdminRooms;
  $("hostForm").addEventListener("submit", saveWebHost);

  document.querySelectorAll("[data-tool]").forEach((b) => {
    b.onclick = () => {
      tool = b.dataset.tool;
      document
        .querySelectorAll("[data-tool]")
        .forEach((x) => x.classList.toggle("active", x === b));
    };
  });

  $("penColor").onchange = () => {};
  $("penSize").oninput = () => {};
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function login(e) {
  e.preventDefault();

  if (!auth) {
    msg(
      "loginMessage",
      "تعذر تهيئة Firebase. تحقق من إعدادات المشروع واتصال الإنترنت.",
    );
    return;
  }

  const email = $("email").value.trim();
  const password = $("password").value;

  if (!email || !password) {
    msg("loginMessage", "أدخل البريد الإلكتروني وكلمة المرور.");
    return;
  }

  msg("loginMessage", "جارٍ الاتصال بالخادم والتحقق من بيانات الدخول...", false);

  const submit = $("loginForm").querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;

  try {
    const result = await withTimeout(
      auth.signInWithEmailAndPassword(email, password),
      20000,
      "انتهت مهلة تسجيل الدخول. تحقق من الإنترنت وإعدادات Firebase ثم حاول مجدداً.",
    );

    currentUser = result.user;
    msg(
      "loginMessage",
      "تم تسجيل الدخول بنجاح. جارٍ تحميل بيانات الحساب...",
      false,
    );
    await refreshSession();
  } catch (err) {
    const code = err && err.code ? String(err.code) : "";

    const messages = {
      "auth/invalid-email": "صيغة البريد الإلكتروني غير صحيحة.",
      "auth/user-disabled": "هذا الحساب معطل في Firebase Authentication.",
      "auth/user-not-found":
        "لا يوجد حساب بهذا البريد في مشروع Firebase الحالي.",
      "auth/wrong-password": "كلمة المرور غير صحيحة.",
      "auth/invalid-credential": "بيانات الدخول غير صحيحة أو لم يتم قبولها.",
      "auth/network-request-failed":
        "تعذر الاتصال بـالخادم . تحقق من الإنترنت أو جرّب شبكة أخرى.",
      "auth/too-many-requests": "محاولات كثيرة. انتظر قليلاً ثم حاول مجدداً.",
      "auth/operation-not-allowed":
        "طريقة Email/Password غير مفعلة في Firebase Authentication.",
    };

    msg("loginMessage", messages[code] || friendly(err));
  } finally {
    if (submit) submit.disabled = false;
  }
}

async function activateAccount(e) {
  e.preventDefault();

  msg("activateMessage", "جارٍ إنشاء الحساب والتحقق من الدعوة...", false);

  let createdUser = null;
  isActivating = true;

  try {
    const email = $("activateEmail").value.trim().toLowerCase();
    const password = $("activatePassword").value;
    const code = $("invitationCode").value.trim().toUpperCase();

    if (auth.currentUser && auth.currentUser.email.toLowerCase() === email)
      createdUser = auth.currentUser;
    else
      createdUser = (await auth.createUserWithEmailAndPassword(email, password))
        .user;

    currentUser = createdUser;

    const token = await createdUser.getIdToken(true);
    await call("redeemInvitation", token, code);

    msg("activateMessage", "تم تفعيل الحساب بنجاح. جارٍ فتح النظام...", false);

    isActivating = false;
    await refreshSession();
  } catch (err) {
    isActivating = false;
    msg(
      "activateMessage",
      friendly(err) +
        " إذا تم إنشاء الحساب بالفعل، أعد إدخال البريد نفسه ورمز الدعوة الصحيح لإكمال التفعيل.",
    );
  }
}

async function refreshSession() {
  if (sessionLoadPromise) return sessionLoadPromise;

  sessionLoadPromise = (async () => {
    try {
      msg(
        "loginMessage",
        "تم التحقق من الخادم . جارٍ تحميل ملف المستخدم من النظام...",
        false,
      );

      idToken = await withTimeout(
        currentUser.getIdToken(true),
        15000,
        "تعذر الحصول على رمز التحقق من الخادم . أعد المحاولة.",
      );

      const data = await withTimeout(
        call("getAppData", idToken),
        25000,
        "تم تسجيل الدخول إلى الخادم لكن النظام لم يستجب عند تحميل بيانات المستخدم. تحقق من نشر Web App وصلاحيات الوصول إلى Firebase Realtime Database.",
      );

      profile = data.user;
      setBadge("متصل", true);
      renderDashboard();
      msg("loginMessage", "", false);
    } catch (e) {
      setBadge("تعذر التحقق");
      show("loginView");
      msg("loginMessage", friendly(e));

      if (currentUser && currentUser.email) {
        $("activateEmail").value = currentUser.email;
        $("activateForm").classList.remove("hidden");
      }
    } finally {
      sessionLoadPromise = null;
    }
  })();

  return sessionLoadPromise;
}

function renderDashboard() {
  show("dashboardView");

  $("welcomeTitle").textContent = "مرحباً، " + (profile.name || profile.email);

  $("roleLabel").textContent =
    {
      superadmin: "نبع التناسي",
      teacher: "الدكتور",
      student: "الطالب",
    }[profile.role] || "مستخدم";

  $("adminPanel").classList.toggle("hidden", profile.role !== "superadmin");
  $("teacherPanel").classList.toggle(
    "hidden",
    !["teacher", "superadmin"].includes(profile.role),
  );
  $("studentPanel").classList.toggle("hidden", profile.role !== "student");

  if (profile.role === "student") renderOpenRooms();

  $("scheduleForm").classList.toggle(
    "hidden",
    !["teacher", "superadmin"].includes(profile.role),
  );
  $("adminRoomsPanel").classList.toggle(
    "hidden",
    profile.role !== "superadmin",
  );
  loadSchedule();
  if (profile.role === "superadmin") {
    loadAdminRooms();
    loadWebHost();
  }
}

async function renderOpenRooms() {
  try {
    const data = await call("getAppData", idToken);
    const rooms = data.activeRooms || [];

    $("studentRooms").innerHTML = rooms.length
      ? rooms
          .map(
            (r) =>
              `<div class="room-chip">${esc(r.title)} · ${esc(r.teacherName || "")}</div>`,
          )
          .join("")
      : "<span class='muted tiny'>لا توجد محاضرات نشطة حالياً.</span>";
  } catch (e) {}
}

async function createInvite(e) {
  e.preventDefault();

  try {
    const r = await call(
      "createInvitation",
      idToken,
      $("inviteEmail").value,
      $("inviteRole").value,
      $("inviteName").value,
    );

    $("inviteResult").classList.remove("hidden");
    $("inviteResult").innerHTML =
      `تم إنشاء دعوة لـ <b>${esc(r.name)}</b> (${esc(r.email)}).<br>
      رمز الدعوة: <strong>${esc(r.code)}</strong><br>
      أرسل الرمز للمستخدم. عليه إنشاء حساب Firebase بنفس البريد ثم إدخال الرمز في صفحة تفعيل الحساب.`;
  } catch (err) {
    $("inviteResult").classList.remove("hidden");
    $("inviteResult").textContent = friendly(err);
  }
}

async function createClass(e) {
  e.preventDefault();

  try {
    const r = await call(
      "createRoom",
      idToken,
      $("roomTitle").value,
      $("roomCourse").value,
    );

    $("createdRoom").classList.remove("hidden");
    $("createdRoom").innerHTML = `تم إنشاء المحاضرة: <b>${esc(r.title)}</b><br>
      رمز الدخول: <strong style="font-size:25px;color:#147a48">${esc(r.entryCode)}</strong><br>
      <button class="btn primary" id="openCreatedRoom">فتح المحاضرة</button>`;

    $("openCreatedRoom").onclick = () => enterRoom(r.entryCode);
  } catch (err) {
    $("createdRoom").classList.remove("hidden");
    $("createdRoom").textContent = friendly(err);
  }
}

async function joinClass(e) {
  e.preventDefault();
  await enterRoom($("entryCode").value);
}

async function enterRoom(code) {
  try {
    const joined = await call("joinRoom", idToken, code);
    currentRoom = joined.room;

    /*
      لا نستخدم onDisconnect().remove() هنا:
      قواعد Firebase الحالية لا تمنح العميل صلاحية الكتابة داخل attendees.
      الانضمام وتحديث الحضور تتم معالجتهما من الخادم.
    */

    isTeacher = ["teacher", "superadmin"].includes(profile.role);
    studentMicApproved = false;

    show("classroomView");

    $("classTitle").textContent = currentRoom.title;
    $("classMeta").textContent =
      (currentRoom.course || "") +
      (currentRoom.teacherName ? " · " + currentRoom.teacherName : "");

    $("requestsPanel").classList.toggle("hidden", !isTeacher);
    $("participantsPanel").classList.toggle("hidden", !isTeacher);
    $("classroomView").classList.add("board-fill");
    document.body.classList.add("board-fill");
    $("classroomView").classList.toggle("is-teacher", isTeacher);
    $("classroomView").classList.toggle("is-student", !isTeacher);
    teacherMicOn = false;
    $("boardAccessPanel").classList.toggle("hidden", !isTeacher);
    $("endRoomBtn").classList.toggle("hidden", !isTeacher);
    $("requestSpeakBtn").classList.toggle("hidden", isTeacher);

    $("requestSpeakBtn").disabled = false;
    $("micBtn").disabled = !isTeacher;
    $("micBtn").textContent = isTeacher
      ? "تشغيل الميكروفون"
      : "الميكروفون بانتظار موافقة الدكتور";

    setupBoard();
    subscribeRoom();
    watchRoomStatus();

    await connectLiveKit(false);
  } catch (e) {
    notify(friendly(e));
  }
}

/* =========================================================
   السبورة التفاعلية - دعم أحجام الشاشات المختلفة
   ========================================================= */

function setupBoard() {
  boardCanvas = $("whiteboard");

  if (!boardCanvas) {
    console.error("لم يتم العثور على عنصر whiteboard.");
    return;
  }

  ctx = boardCanvas.getContext("2d");

  if (!ctx) {
    console.error("تعذر إنشاء Canvas context.");
    return;
  }

  /* منع تكرار مستمعي Firebase عند إعادة دخول الفصل */
  if (boardRef && boardChildAdded) {
    boardRef.off("child_added", boardChildAdded);
  }

  if (boardResizeHandler) {
    window.removeEventListener("resize", boardResizeHandler);
  }

  boardEventsCache = [];
  boardEventKeys = new Set();

  drawing = false;
  lastPoint = null;
  strokeBuffer = [];
  strokeStyle = null;

  boardCanvas.style.touchAction = "none";

  /*
    ضبط حجم Canvas الفعلي حسب حجم العنصر وكثافة الشاشة.
    الرسم يتم بوحدات CSS pixels، وليس بوحدات البكسل الفعلية.
  */
  resizeBoardCanvas();

  boardResizeHandler = () => {
    resizeBoardCanvas();
  };

  window.addEventListener("resize", boardResizeHandler);

  /* إعادة ضبط الـcanvas عند تغيّر حجم الحاوية لأي سبب (مثل تغيّر لوحة الصوت) */
  if (boardObserver) boardObserver.disconnect();
  if (window.ResizeObserver) {
    boardObserver = new ResizeObserver(() => resizeBoardCanvas());
    boardObserver.observe(boardCanvas.parentElement);
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", boardResizeHandler);
  }

  const point = (e) => {
    const r = boardCanvas.getBoundingClientRect();

    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
    };
  };

  boardCanvas.onpointerdown = (e) => {
    if (!canWrite) return;

    e.preventDefault();

    drawing = true;
    lastPoint = point(e);
    strokeBuffer = [lastPoint];
    lastStrokeFlush = Date.now();

    strokeStyle = {
      color: tool === "eraser" ? "#ffffff" : $("penColor").value,
      size:
        tool === "eraser"
          ? Math.max(18, Number($("penSize").value) * 4)
          : Number($("penSize").value),
    };

    try {
      boardCanvas.setPointerCapture(e.pointerId);
    } catch (err) {}
  };

  boardCanvas.onpointermove = (e) => {
    if (!drawing || !canWrite) return;

    e.preventDefault();

    const p = point(e);

    paintSegment(lastPoint, p, strokeStyle.color, strokeStyle.size);

    lastPoint = p;
    strokeBuffer.push(p);

    if (Date.now() - lastStrokeFlush >= 100) {
      flushStroke(false);
    }
  };

  const finishStroke = () => {
    if (!drawing) return;

    flushStroke(true);

    drawing = false;
    lastPoint = null;
    strokeBuffer = [];
    strokeStyle = null;
  };

  boardCanvas.onpointerup = finishStroke;
  boardCanvas.onpointercancel = finishStroke;
  boardCanvas.onlostpointercapture = finishStroke;

  canWrite = isTeacher;
  updateWriterStatus();

  boardRef = db.ref("rooms/" + currentRoom.roomId + "/boardEvents");

  /*
    استقبال الأحداث الجديدة.
    يتم حفظ الأحداث محلياً حتى نستطيع إعادة رسمها عند تغيير حجم الشاشة.
  */
  boardChildAdded = (snap) => {
    const key = snap.key;
    const ev = snap.val();

    if (!ev || !key) return;
    if (boardEventKeys.has(key)) return;

    boardEventKeys.add(key);
    boardEventsCache.push({
      key: key,
      event: ev,
    });

    /*
      إذا كان الحدث صادراً من المستخدم الحالي فقد تم رسمه محلياً بالفعل.
      نحتفظ به في الذاكرة لإعادة الرسم لاحقاً، دون رسمه مرتين.
    */
    if (
      ev.uid &&
      currentUser &&
      ev.uid === currentUser.uid &&
      ev.type !== "clear"
    ) {
      return;
    }

    drawBoardEvent(ev);
  };

  const boardReadError = (error) => {
    console.error("Board Firebase read error:", error);

    const message =
      "تعذر استقبال الكتابة من السبورة: " +
      (error && error.message ? error.message : "تحقق من صلاحيات Firebase.");

    if ($("boardStatus")) $("boardStatus").textContent = message;
    if ($("classMessage")) msg("classMessage", message);
  };

  boardRef.on("child_added", boardChildAdded, boardReadError);

  if (isTeacher) {
    writersRef = db.ref("rooms/" + currentRoom.roomId + "/writers");
    writersRef.on("value", renderWriters);
  } else {
    permissionRef = db.ref(
      "rooms/" + currentRoom.roomId + "/writers/" + currentUser.uid,
    );

    permissionRef.on("value", (s) => {
      canWrite = s.val() === true;
      updateWriterStatus();
    });
  }
}

/*
  تغيير حجم Canvas مع الاحتفاظ بالرسم.
  بعد ضبط الحجم الجديد تتم إعادة تشغيل أحداث السبورة المحفوظة.
*/
function resizeBoardCanvas() {
  if (!boardCanvas || !ctx) return;

  const rect = boardCanvas.getBoundingClientRect();

  if (rect.width <= 0 || rect.height <= 0) return;

  boardCssWidth = rect.width;
  boardCssHeight = rect.height;

  const dpr = Math.max(1, window.devicePixelRatio || 1);

  const newWidth = Math.max(1, Math.round(rect.width * dpr));
  const newHeight = Math.max(1, Math.round(rect.height * dpr));

  if (boardCanvas.width !== newWidth || boardCanvas.height !== newHeight) {
    boardCanvas.width = newWidth;
    boardCanvas.height = newHeight;
  }

  /*
    تحويل نظام الرسم إلى CSS pixels.
    هذا يمنع اختلاف كثافة البكسلات بين Android واللابتوب من التأثير
    في مواقع الخطوط وسماكتها.
  */
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  boardScale = {
    x: rect.width,
    y: rect.height,
  };

  redrawBoard();
}

/* مسح اللوحة وإعادة رسم الأحداث بترتيبها */
function redrawBoard() {
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, boardCanvas.width, boardCanvas.height);
  ctx.restore();

  const dpr = Math.max(1, window.devicePixelRatio || 1);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  boardEventsCache.forEach((item) => {
    drawBoardEvent(item.event);
  });
}

/*
  تحويل إحداثيات الحدث إلى أبعاد شاشة الجهاز الحالي.

  الأحداث الجديدة:
  coordMode = normalized
  x و y بين 0 و 1.

  الأحداث القديمة:
  يتم استخدام width و height إن كانا موجودين.
  وإذا لم يكونا موجودين، يتم التعامل معها كإحداثيات بكسل قديمة.
*/
function convertBoardPoint(point, ev) {
  if (!point) return null;

  let x = Number(point.x);
  let y = Number(point.y);

  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  if (ev.coordMode === "normalized") {
    x = x * boardCssWidth;
    y = y * boardCssHeight;
  } else if (Number(ev.width) > 0 && Number(ev.height) > 0) {
    x = (x / Number(ev.width)) * boardCssWidth;
    y = (y / Number(ev.height)) * boardCssHeight;
  }

  return { x: x, y: y };
}

function drawBoardEvent(ev) {
  if (!ev || !ctx) return;

  if (ev.type === "clear") {
    ctx.clearRect(0, 0, boardCssWidth, boardCssHeight);
    return;
  }

  if (ev.type === "line") {
    const a = convertBoardPoint(ev.a, ev);
    const b = convertBoardPoint(ev.b, ev);

    if (a && b) {
      paintSegment(a, b, ev.color, ev.size);
    }

    return;
  }

  if (ev.type === "path") {
    if (!Array.isArray(ev.points) || !ev.points.length) return;

    const points = ev.points
      .map((p) => convertBoardPoint(p, ev))
      .filter(Boolean);

    drawPath(points, ev.color, ev.size);
  }
}

function paintSegment(a, b, color, size) {
  if (!a || !b || !ctx) return;

  ctx.save();
  ctx.strokeStyle = color || "#172b22";
  ctx.lineWidth = Number(size) || 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();

  ctx.restore();
}

function drawPath(points, color, size) {
  if (!Array.isArray(points) || !points.length || !ctx) return;

  ctx.save();
  ctx.strokeStyle = color || "#172b22";
  ctx.fillStyle = color || "#172b22";
  ctx.lineWidth = Number(size) || 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(
      points[0].x,
      points[0].y,
      Math.max(1, (Number(size) || 3) / 2),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);

    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }

    ctx.stroke();
  }

  ctx.restore();
}

/*
  إرسال الكتابة إلى Firebase بإحداثيات نسبية.
  هذا هو التغيير الأساسي الذي يعالج اختلاف حجم شاشة اللابتوب والهاتف.
*/
function flushStroke(force = false) {
  if (!boardRef || !strokeStyle || !strokeBuffer || !strokeBuffer.length)
    return;

  if (strokeBuffer.length < 2 && !force) return;

  const rect = boardCanvas.getBoundingClientRect();

  if (rect.width <= 0 || rect.height <= 0) return;

  const normalizedPoints = strokeBuffer.map((p) => ({
    x: p.x / rect.width,
    y: p.y / rect.height,
  }));

  const event = {
    type: "path",
    coordMode: "normalized",
    points: normalizedPoints,
    width: rect.width,
    height: rect.height,
    color: strokeStyle.color,
    size: strokeStyle.size,
    uid: currentUser.uid,
    at: Date.now(),
  };

  boardRef.push(event).catch((error) => {
    console.error("Board write error:", error);

    if ($("boardStatus")) {
      $("boardStatus").textContent =
        "تعذر إرسال الكتابة إلى الطلاب. تحقق من صلاحيات Firebase.";
    }
  });

  /*
    الاحتفاظ بالنقطة الأخيرة لاستكمال الخط إذا كان الإرسال جزئياً.
  */
  if (!force && lastPoint) {
    strokeBuffer = [lastPoint];
  } else {
    strokeBuffer = [];
  }

  lastStrokeFlush = Date.now();
}

async function clearBoard() {
  if (!isTeacher) return;

  if (!(await askConfirm("هل تريد مسح السبورة للجميع؟"))) return;

  if (!boardRef) return;

  boardRef
    .push({
      type: "clear",
      uid: currentUser.uid,
      at: Date.now(),
    })
    .catch((error) => {
      console.error("Board clear error:", error);
      notify("تعذر مسح السبورة لدى الجميع. تحقق من صلاحيات Firebase.");
    });
}

function updateWriterStatus() {
  if ($("writerStatus")) {
    $("writerStatus").textContent = canWrite
      ? "لديك صلاحية الكتابة"
      : "المشاهدة فقط";
  }

  if (boardCanvas) {
    boardCanvas.style.cursor = canWrite ? "crosshair" : "default";
  }
}

/* =========================================================
   الحضور وطلبات التحدث
   ========================================================= */

function subscribeRoom() {
  roomRef = db.ref("rooms/" + currentRoom.roomId);

  if (isTeacher)
    roomRef.child("attendees").on("value", (s) => {
      const v = s.val() || {};
      const a = Object.values(v);

      $("participantsCount").textContent = a.length;

      $("participantsList").innerHTML = a
        .map(
          (x) =>
            `<div class="person">
        <span>
          <i class="participant-avatar">${esc((x.name || "?").slice(0, 1))}</i>
          ${esc(x.name || "مشارك")}
        </span>
        <small>${x.role === "teacher" ? "دكتور" : x.role === "student" ? "طالب" : "إدارة"}</small>
      </div>`,
        )
        .join("");
    });

  roomRef.child("speakRequests").on("value", (s) => {
    const r = (s.val() || {})[currentUser.uid];

    if (isTeacher) {
      renderRequests(s.val() || {});
    } else if (r && r.status === "approved" && !studentMicApproved) {
      enableStudentMicPermission();
    } else if (r && r.status !== "approved" && studentMicApproved) {
      revokeStudentMicPermission();
    }

    if (!isTeacher) updateSpeakButton(r);
  });
}

function renderRequests(items) {
  const list = Object.values(items).filter((x) => x.status === "pending");

  $("requestsList").innerHTML = list.length
    ? list
        .map(
          (x) =>
            `<div class="request-item">
        <b>${esc(x.name)}</b><br>
        <button class="btn primary" data-approve="${esc(x.uid)}">موافقة</button>
        <button class="btn outline" data-reject="${esc(x.uid)}">رفض</button>
      </div>`,
        )
        .join("")
    : "<span class='muted tiny'>لا توجد طلبات معلقة.</span>";

  document.querySelectorAll("[data-approve]").forEach((b) => {
    b.onclick = () => decide(b.dataset.approve, true);
  });

  document.querySelectorAll("[data-reject]").forEach((b) => {
    b.onclick = () => decide(b.dataset.reject, false);
  });
}

async function decide(uid, ok) {
  try {
    await call("decideSpeakRequest", idToken, currentRoom.roomId, uid, ok);
  } catch (e) {
    notify(friendly(e));
  }
}

function renderWriters(s) {
  const v = s.val() || {};

  $("writersList").innerHTML =
    Object.entries(v)
      .map(
        ([uid, allowed]) =>
          `<div class="person">
      <span>${esc(uid.slice(0, 8))}</span>
      <button class="btn outline" data-writer="${esc(uid)}" data-allowed="${!allowed}">
        ${allowed ? "سحب الإذن" : "السماح"}
      </button>
    </div>`,
      )
      .join("") || "<span class='muted tiny'>لا توجد صلاحيات إضافية.</span>";

  document.querySelectorAll("[data-writer]").forEach((b) => {
    b.onclick = async () => {
      await call(
        "setBoardPermission",
        idToken,
        currentRoom.roomId,
        b.dataset.writer,
        b.dataset.allowed === "true",
      );
    };
  });
}

async function requestSpeak() {
  try {
    await call("requestToSpeak", idToken, currentRoom.roomId);

    $("audioState").textContent = "تم إرسال طلب التحدث إلى الدكتور.";
    $("requestSpeakBtn").disabled = true;
  } catch (e) {
    msg("classMessage", friendly(e));
  }
}

/* =========================================================
   LiveKit - الصوت المباشر
   ========================================================= */

let audioRetryTimer = null;

async function connectLiveKit(allowStudentPublish) {
  clearTimeout(audioRetryTimer);
  try {
    if (!window.LivekitClient) throw new Error("تعذر تحميل مكتبة LiveKit.");

    const result = await call(
      "getLiveKitToken",
      idToken,
      currentRoom.roomId,
      !!allowStudentPublish,
    );
    if (!result || !result.url || !result.token)
      throw new Error("لم يتم استلام عنوان LiveKit أو رمز الاتصال من الخادم.");
    if (!String(result.url).startsWith("wss://"))
      throw new Error("عنوان LiveKit غير صحيح. يجب أن يبدأ بـ wss://");

    if (livekitRoom) {
      const old = livekitRoom;
      livekitRoom = null;
      await old.disconnect();
    }

    const room = new LivekitClient.Room({
      adaptiveStream: true,
      dynacast: true,
    });
    livekitRoom = room;

    room.on(LivekitClient.RoomEvent.TrackSubscribed, (track) => {
      if (track.kind !== "audio") return;
      const el = track.attach();
      el.autoplay = true;
      el.playsInline = true;
      document.body.appendChild(el);
    });

    room.on(LivekitClient.RoomEvent.TrackUnsubscribed, (track) => {
      track.detach().forEach((el) => el.remove());
    });

    room.on(LivekitClient.RoomEvent.AudioPlaybackStatusChanged, () => {
      $("unlockAudioBtn").classList.toggle("hidden", room.canPlaybackAudio);
    });

    room.on(LivekitClient.RoomEvent.DataReceived, (payload) => {
      try {
        const m = JSON.parse(new TextDecoder().decode(payload));
        if (m && m.type === "teacherMic") onTeacherMic(!!m.on);
      } catch (e) {}
    });

    room.on(LivekitClient.RoomEvent.ParticipantConnected, () => {
      if (isTeacher) sendTeacherMicState();
    });

    room.on(LivekitClient.RoomEvent.ParticipantDisconnected, (p) => {
      if (!isTeacher && currentRoom && p.identity === currentRoom.teacherUid) {
        teacherMicOn = false;
        refreshStudentMicButton();
      }
    });

    room.on(LivekitClient.RoomEvent.Disconnected, () => {
      if (room !== livekitRoom || !currentRoom) return;
      $("audioState").textContent =
        "انقطع الاتصال الصوتي، جارٍ إعادة الاتصال...";
      audioRetryTimer = setTimeout(() => {
        if (currentRoom) connectLiveKit(studentMicApproved);
      }, 2000);
    });

    await room.connect(result.url, result.token);
    await room.startAudio().catch(() => {});

    $("unlockAudioBtn").classList.toggle("hidden", room.canPlaybackAudio);
    $("audioState").textContent = room.canPlaybackAudio
      ? "متصل بالصوت المباشر"
      : "اضغط «تفعيل الصوت» لسماع المحاضرة";

    if (isTeacher) {
      $("micBtn").textContent = "تشغيل الميكروفون";
      $("micBtn").disabled = false;
    } else {
      $("micBtn").disabled = !studentMicApproved;
      $("micBtn").textContent = studentMicApproved
        ? "تشغيل ميكروفون الطالب"
        : "الميكروفون بانتظار موافقة الدكتور";
    }
  } catch (e) {
    $("audioState").textContent = "تعذر الاتصال الصوتي: " + friendly(e);
    $("micBtn").disabled = true;
  }
}

async function unlockAudio() {
  if (!livekitRoom) return;
  try {
    await livekitRoom.startAudio();
  } catch (e) {
    notify("تعذر تفعيل الصوت: " + friendly(e));
  }
  $("unlockAudioBtn").classList.toggle("hidden", livekitRoom.canPlaybackAudio);
}

async function enableStudentMicPermission() {
  if (isTeacher || studentMicApproved || reconnectingAudio) return;

  reconnectingAudio = true;

  try {
    studentMicApproved = true;

    await connectLiveKit(true);

    $("audioState").textContent = "وافق الدكتور. يمكنك تشغيل الميكروفون الآن.";
    $("micBtn").disabled = false;
    $("micBtn").textContent = "تشغيل ميكروفون الطالب";
  } finally {
    reconnectingAudio = false;
  }
}

async function revokeStudentMicPermission() {
  if (isTeacher || !studentMicApproved || reconnectingAudio) return;

  reconnectingAudio = true;

  try {
    studentMicApproved = false;

    await connectLiveKit(false);

    $("audioState").textContent = "تم إيقاف صلاحية التحدث. يمكنك الاستماع فقط.";
    $("micBtn").disabled = true;
    $("micBtn").textContent = "الميكروفون بانتظار موافقة الدكتور";
  } finally {
    reconnectingAudio = false;
  }
}

async function toggleMic() {
  if (!livekitRoom || (!isTeacher && !studentMicApproved)) return;

  const lp = livekitRoom.localParticipant;
  const enabled = lp.isMicrophoneEnabled;

  if (!isTeacher && !enabled && teacherMicOn) {
    notify("الدكتور يتحدث الآن. انتظر حتى ينتهي.");
    return;
  }

  try {
    await lp.setMicrophoneEnabled(!enabled);

    if (isTeacher) {
      teacherMicOn = !enabled;
      sendTeacherMicState();
      $("micBtn").textContent = enabled
        ? "تشغيل الميكروفون"
        : "إيقاف الميكروفون";
      $("audioState").textContent = enabled
        ? "الميكروفون متوقف"
        : "الدكتور يتحدث الآن";
    } else {
      refreshStudentMicButton();
      $("audioState").textContent = enabled
        ? "الميكروفون متوقف"
        : "الطالب يتحدث الآن";
    }
  } catch (e) {
    const embedded = window.self !== window.top;
    notify(
      "تعذر استخدام الميكروفون: " +
        friendly(e) +
        (embedded
          ? "\n\nالصفحة تعمل داخل إطار، وقد يمنع ذلك الوصول إلى الميكروفون."
          : ""),
    );
  }
}

/* =========================================================
   إنهاء المحاضرة والخروج
   ========================================================= */

async function endCurrentRoom() {
  if (
    !currentRoom ||
    !isTeacher ||
    !(await askConfirm("هل تريد إنهاء المحاضرة وإغلاق رمز الدخول للجميع؟"))
  )
    return;

  try {
    await call("endRoom", idToken, currentRoom.roomId);
    await leaveClass();
    notify("تم إنهاء المحاضرة.");
  } catch (e) {
    notify(friendly(e));
  }
}

async function leaveClass() {
  const r = livekitRoom;
  livekitRoom = null;
  if (r) await r.disconnect();

  if (boardRef) {
    if (boardChildAdded) {
      boardRef.off("child_added", boardChildAdded);
    }
    boardRef.off();
  }

  if (currentRoom) {
    const rr = db.ref("rooms/" + currentRoom.roomId);
    rr.child("attendees").off();
    rr.child("speakRequests").off();
    rr.child("status").off();
  }
  if (roomRef) roomRef.off();
  if (writersRef) writersRef.off();
  if (permissionRef) permissionRef.off();

  /*
    لا نحاول حذف attendee من المتصفح لأن قواعد Firebase الحالية
    لا تسمح للعميل بالكتابة داخل attendees.
  */

  if (boardResizeHandler) {
    window.removeEventListener("resize", boardResizeHandler);

    if (window.visualViewport) {
      window.visualViewport.removeEventListener("resize", boardResizeHandler);
    }
  }

  if (boardCanvas) {
    boardCanvas.onpointerdown = null;
    boardCanvas.onpointermove = null;
    boardCanvas.onpointerup = null;
    boardCanvas.onpointercancel = null;
    boardCanvas.onlostpointercapture = null;
  }

  boardRef = null;
  boardChildAdded = null;
  roomRef = null;
  writersRef = null;
  permissionRef = null;
  boardResizeHandler = null;

  boardEventsCache = [];
  boardEventKeys.clear();

  currentRoom = null;
  studentMicApproved = false;
  drawing = false;

  document.body.classList.remove("board-fill");
  if (boardObserver) {
    boardObserver.disconnect();
    boardObserver = null;
  }

  show("dashboardView");
}

/* =========================================================
   الجدول الدراسي وإدارة المحاضرات
   ========================================================= */

function fmtDate(iso) {
  const d = new Date(iso);
  return isNaN(d)
    ? ""
    : d.toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" });
}

function watchRoomStatus() {
  const st = db.ref("rooms/" + currentRoom.roomId + "/status");
  st.on("value", (s) => {
    if (!currentRoom || s.val() === "live") return;
    if (!isTeacher) notify("تم إنهاء المحاضرة.");
    leaveClass();
  });
}

async function loadSchedule() {
  try {
    const items = await call("listSchedule", idToken);
    renderSchedule(items || []);
  } catch (e) {
    msg("scheduleMessage", friendly(e));
  }
}

function renderSchedule(items) {
  const canDelete = (s) =>
    profile.role === "superadmin" || s.teacherUid === profile.uid;

  $("scheduleList").innerHTML = items.length
    ? items
        .map(
          (s) => `<div class="room-chip">
        <b>${esc(s.title)}</b>${s.course ? " · " + esc(s.course) : ""}<br>
        <small>${esc(s.teacherName)} · ${fmtDate(s.startsAt)} – ${fmtDate(s.endsAt)}</small>
        ${canDelete(s) ? ` <button class="btn outline" data-del-sch="${esc(s.id)}">حذف</button>` : ""}
      </div>`,
        )
        .join("")
    : "<span class='muted tiny'>لا توجد محاضرات مجدولة قادمة.</span>";

  document.querySelectorAll("[data-del-sch]").forEach((b) => {
    b.onclick = async () => {
      if (!(await askConfirm("هل تريد حذف هذا الموعد من الجدول؟"))) return;
      try {
        await call("deleteSchedule", idToken, b.dataset.delSch);
        loadSchedule();
      } catch (e) {
        msg("scheduleMessage", friendly(e));
      }
    };
  });
}

async function createScheduleEntry(e) {
  e.preventDefault();
  msg("scheduleMessage", "", false);

  if (!$("schStart").value || !$("schEnd").value) {
    msg("scheduleMessage", "أدخل وقت البداية والنهاية.");
    return;
  }

  try {
    const startsAt = new Date($("schStart").value).toISOString();
    const endsAt = new Date($("schEnd").value).toISOString();

    await call(
      "createSchedule",
      idToken,
      $("schTitle").value,
      $("schCourse").value,
      startsAt,
      endsAt,
    );

    $("scheduleForm").reset();
    msg("scheduleMessage", "تمت إضافة المحاضرة إلى الجدول.", false);
    loadSchedule();
  } catch (err) {
    msg("scheduleMessage", friendly(err));
  }
}

async function loadAdminRooms() {
  try {
    const rooms = await call("listAllRooms", idToken);

    $("adminRoomsList").innerHTML = rooms.length
      ? rooms
          .map(
            (r) => `<div class="room-chip">
          <b>${esc(r.title)}</b>${r.course ? " · " + esc(r.course) : ""}<br>
          <small>${esc(r.teacherName)} · ${r.status === "live" ? "مباشرة" : "منتهية"} · رمز ${esc(r.entryCode)}</small>
          <button class="btn danger" data-del-room="${esc(r.roomId)}">حذف</button>
        </div>`,
          )
          .join("")
      : "<span class='muted tiny'>لا توجد محاضرات.</span>";

    document.querySelectorAll("[data-del-room]").forEach((b) => {
      b.onclick = () => deleteRoomAdmin(b.dataset.delRoom);
    });
  } catch (e) {
    $("adminRoomsList").textContent = friendly(e);
  }
}

async function deleteRoomAdmin(roomId) {
  if (
    !(await askConfirm(
      "حذف المحاضرة نهائياً؟ إذا كانت مباشرة فسيتم إنهاؤها أولاً.",
    ))
  )
    return;
  try {
    await call("deleteRoom", idToken, roomId);
    loadAdminRooms();
  } catch (e) {
    notify(friendly(e));
  }
}

/* =========================================================
   أولوية الدكتور في الكلام
   ========================================================= */

let teacherMicOn = false;

function sendTeacherMicState() {
  if (!livekitRoom || !isTeacher) return;
  const data = new TextEncoder().encode(
    JSON.stringify({ type: "teacherMic", on: teacherMicOn }),
  );
  livekitRoom.localParticipant
    .publishData(data, { reliable: true })
    .catch(() => {});
}

function onTeacherMic(on) {
  if (isTeacher) return;
  teacherMicOn = on;

  if (on && livekitRoom && livekitRoom.localParticipant.isMicrophoneEnabled) {
    livekitRoom.localParticipant.setMicrophoneEnabled(false).catch(() => {});
  }

  $("audioState").textContent = on
    ? "الدكتور يتحدث الآن"
    : "الدكتور متاح للحديث";
  refreshStudentMicButton();
}

function refreshStudentMicButton() {
  if (isTeacher) return;
  const on = !!(
    livekitRoom && livekitRoom.localParticipant.isMicrophoneEnabled
  );

  if (!studentMicApproved) {
    $("micBtn").disabled = true;
    $("micBtn").textContent = "الميكروفون بانتظار موافقة الدكتور";
    return;
  }

  $("micBtn").disabled = teacherMicOn && !on;
  $("micBtn").textContent = on
    ? "إيقاف الميكروفون"
    : teacherMicOn
      ? "الدكتور يتحدث الآن"
      : "تشغيل ميكروفون الطالب";
}

/* =========================================================
   رسائل داخل الصفحة بدلاً من نوافذ المتصفح
   ========================================================= */

/* =========================================================
   زر طلب التحدث للطالب
   ========================================================= */

function updateSpeakButton(r) {
  const b = $("requestSpeakBtn");
  if (!b) return;

  const status = r && r.status;

  if (status === "pending") {
    b.disabled = true;
    b.textContent = "بانتظار رد الدكتور";
  } else if (status === "approved") {
    b.disabled = true;
    b.textContent = "تمت الموافقة على التحدث";
  } else {
    b.disabled = false;
    b.textContent = "طلب التحدث";
  }
}

/* =========================================================
   نطاق استضافة صفحة الويب (للمدير العام)
   ========================================================= */

async function loadWebHost() {
  try {
    const r = await call("getWebHost", idToken);
    $("hostUrl").value = r.url || "";
  } catch (e) {
    msg("hostMessage", friendly(e));
  }
}

async function saveWebHost(e) {
  e.preventDefault();
  msg("hostMessage", "", false);

  try {
    const r = await call("setWebHostUrl", idToken, $("hostUrl").value.trim());
    $("hostUrl").value = r.url;
    msg("hostMessage", "تم حفظ نطاق الاستضافة.", false);
  } catch (err) {
    msg("hostMessage", friendly(err));
  }
}

function notify(text) {
  let box = document.getElementById("toastBox");
  if (!box) {
    box = document.createElement("div");
    box.id = "toastBox";
    document.body.appendChild(box);
  }
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = String(text);
  box.appendChild(t);
  setTimeout(() => t.remove(), 3800);
}

function askConfirm(text) {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.id = "confirmBox";
    wrap.innerHTML = `<div class="card">
      <p>${esc(text)}</p>
      <div class="actions">
        <button class="btn outline" data-no>إلغاء</button>
        <button class="btn primary" data-yes>موافق</button>
      </div></div>`;
    document.body.appendChild(wrap);
    const done = (v) => {
      wrap.remove();
      resolve(v);
    };
    wrap.querySelector("[data-yes]").onclick = () => done(true);
    wrap.querySelector("[data-no]").onclick = () => done(false);
  });
}

function friendly(e) {
  return (e && e.message ? e.message : String(e)).replace(/^Error:\s*/, "");
}

function esc(v) {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
}

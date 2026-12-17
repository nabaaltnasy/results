
/* =========================================================
   Student Results PRO
   Firebase Authentication + Firestore
   Excel Import
   Decisions: محجوب / ناجح / ملحق
   Public Announcements before login
========================================================= */

const $ = id => document.getElementById(id);

let parsedRows = [];
let loginMode = "student";
let currentStudentId = null;
let studentAnnouncementsUnsubscribe = null;
let adminAnnouncementsUnsubscribe = null;
let publicAnnouncementsUnsubscribe = null;

/* =========================================================
   Firebase Cloud Messaging: Admin announcement push
========================================================= */

const ANNOUNCEMENT_PUSH_ENDPOINT = "https://script.google.com/macros/s/AKfycbxN2Kykq7m_gm3HPbZGjO3A9dDeGqONe8UphmWiFpI_lFWAQGK41FrIBGAsR7lC7JYf/exec";

async function sendAnnouncementPush(announcementId, title, body) {
  if (!ANNOUNCEMENT_PUSH_ENDPOINT.startsWith("https://script.google.com/macros/s/")) {
    throw new Error("لم يتم إعداد رابط خدمة الإشعارات في app.js.");
  }

  if (!auth.currentUser) {
    throw new Error("يجب تسجيل دخول المشرف لإرسال الإشعار.");
  }

  const idToken = await auth.currentUser.getIdToken(true);
  const payload = {
    action: "sendAnnouncementPush",
    idToken: idToken,
    announcementId: String(announcementId),
    title: String(title).slice(0, 120),
    body: String(body).slice(0, 1000),
    type: "announcement"
  };

  await fetch(ANNOUNCEMENT_PUSH_ENDPOINT, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
}

/* =========================================================
   General Helpers
========================================================= */

function show(view) {
  ["authView", "studentView", "adminView"].forEach(id => {
    const element = $(id);
    if (element) {
      element.classList.toggle("hidden", id !== view);
    }
  });
}

function message(id, text, good = false) {
  const element = $(id);
  if (!element) return;

  element.textContent = text;
  element.className = "message " + (good ? "success" : "");
}

function cleanId(v) {
  return String(v ?? "").trim().replace(/\.0$/, "");
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function studentEmail(number) {
  return `${number.toLowerCase()}@students.results.local`;
}

/* =========================================================
   Firebase Initialization Check
========================================================= */

if (
  typeof firebase === "undefined" ||
  !firebase.apps ||
  !firebase.apps.length
) {
  throw new Error(
    "Firebase غير مهيأ. تحقق من ترتيب ملفات Firebase و firebase-config.js."
  );
}

if (typeof auth === "undefined" || typeof db === "undefined") {
  throw new Error(
    "auth أو db غير معرف. تحقق من firebase-config.js."
  );
}

/* =========================================================
   Login Mode
========================================================= */

function setLoginMode(mode) {
  loginMode = mode;

  const admin = mode === "admin";

  $("identityLabel").textContent = admin
    ? "البريد الإلكتروني للمدير"
    : "الرقم الجامعي";

  $("studentNumber").type = admin ? "email" : "text";

  $("studentNumber").placeholder = admin
    ? "example@university.edu"
    : "أدخل الرقم الجامعي";

  $("loginHint").textContent = admin
    ? "دخول المسؤول باستخدام البريد الإلكتروني وكلمة المرور"
    : "سجّل الدخول باستخدام الرقم الجامعي وكلمة المرور";

  $("studentMode").classList.toggle("active", !admin);
  $("adminMode").classList.toggle("active", admin);

  $("registerArea").classList.toggle("hidden", admin);

  $("studentNumber").value = "";
  $("password").value = "";

  message("authMessage", "");
}

$("studentMode").onclick = () => setLoginMode("student");
$("adminMode").onclick = () => setLoginMode("admin");

/* =========================================================
   User Role
========================================================= */

async function getUserRole(uid) {
  const snap = await db.collection("roles").doc(uid).get();

  return snap.exists
    ? String(snap.data().role || "").toLowerCase()
    : "student";
}

/* =========================================================
   Login
========================================================= */

$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();

  const identity = cleanId($("studentNumber").value);
  const password = $("password").value;

  if (
    loginMode === "student" &&
    !/^[0-9A-Za-z_-]{3,30}$/.test(identity)
  ) {
    return message("authMessage", "تحقق من الرقم الجامعي.");
  }

  if (
    loginMode === "admin" &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity)
  ) {
    return message("authMessage", "أدخل بريداً إلكترونياً صحيحاً.");
  }

  message("authMessage", "جارٍ التحقق...");

  try {
    const email = loginMode === "admin"
      ? identity
      : studentEmail(identity);

    await auth.signInWithEmailAndPassword(email, password);

    const role = await getUserRole(auth.currentUser.uid);

    if (loginMode === "admin" && role !== "admin") {
      await auth.signOut();
      return message("authMessage", "هذا الحساب غير مسجل كمدير.");
    }

    if (loginMode === "student" && role === "admin") {
      await auth.signOut();
      return message("authMessage", "اختر دخول الإدارة لهذا الحساب.");
    }

    await routeUser(auth.currentUser);

  } catch (err) {
    console.error(err);

    message(
      "authMessage",
      err.code === "auth/invalid-credential" ||
      err.code === "auth/user-not-found" ||
      err.code === "auth/wrong-password"
        ? "بيانات الدخول غير صحيحة."
        : "تعذر تسجيل الدخول: " + (err.message || err)
    );
  }
});

/* =========================================================
   Student Registration
========================================================= */

$("registerForm").addEventListener("submit", async e => {
  e.preventDefault();

  const number = cleanId($("registerNumber").value);
  const password = $("registerPassword").value;
  const confirmPassword = $("registerPassword2").value;

  if (!/^[0-9A-Za-z_-]{3,30}$/.test(number)) {
    return message("authMessage", "الرقم الجامعي غير صحيح.");
  }

  if (password.length < 6) {
    return message("authMessage", "كلمة المرور يجب ألا تقل عن 6 أحرف.");
  }

  if (password !== confirmPassword) {
    return message("authMessage", "كلمتا المرور غير متطابقتين.");
  }

  message("authMessage", "جارٍ التحقق من الرقم الجامعي...");

  try {
    const enrollmentRef = db.collection("enrollments").doc(number);
    const enrollment = await enrollmentRef.get();

    if (!enrollment.exists) {
      return message(
        "authMessage",
        "هذا الرقم الجامعي غير موجود في سجلات الطلاب المعتمدة. راجع الإدارة."
      );
    }

    const data = enrollment.data();

    if (data.active !== true) {
      return message("authMessage", "هذا الرقم الجامعي غير نشط. راجع الإدارة.");
    }

    if (data.claimedBy) {
      return message("authMessage", "تم إنشاء حساب لهذا الرقم الجامعي مسبقاً.");
    }

    message("authMessage", "جارٍ إنشاء الحساب...");

    const credential = await auth.createUserWithEmailAndPassword(
      studentEmail(number),
      password
    );

    const uid = credential.user.uid;
    const batch = db.batch();

    batch.update(enrollmentRef, {
      claimedBy: uid
    });

    batch.set(db.collection("students").doc(uid), {
      uid,
      studentNumber: number,
      name: String(data.name || ""),
      department: String(data.department || ""),
      academicYear: String(data.academicYear || ""),
      semester: String(data.semester || ""),
      active: true,
      createdAt: new Date()
    });

    await batch.commit();

    message(
      "authMessage",
      "تم إنشاء حسابك بنجاح. جارٍ فتح النتيجة...",
      true
    );

    await routeUser(credential.user);

  } catch (err) {
    console.error(err);

    let text = "تعذر إنشاء الحساب: " + (err.message || err);

    if (err.code === "auth/email-already-in-use") {
      text = "هذا الرقم الجامعي لديه حساب بالفعل. استخدم تسجيل الدخول.";
    } else if (err.code === "permission-denied") {
      text = "رفضت قواعد Firestore العملية. تحقق من صلاحيات التسجيل.";
    }

    message("authMessage", text);
  }
});

/* =========================================================
   Announcement Date
========================================================= */

function formatAnnouncementDate(value) {
  if (!value) return "تاريخ النشر غير متاح";

  const date = typeof value.toDate === "function"
    ? value.toDate()
    : new Date(value);

  return Number.isNaN(date.getTime())
    ? "تاريخ النشر غير متاح"
    : date.toLocaleString("ar", {
        dateStyle: "medium",
        timeStyle: "short"
      });
}

/* =========================================================
   Public Announcements - Before Login
========================================================= */

function renderPublicAnnouncements(docs) {
  const host = $("publicAnnouncementsList");
  if (!host) return;

  if (!docs.length) {
    host.innerHTML = `
      <div class="no-announcements">
        <span>📢</span>
        <p>لا توجد إعلانات منشورة حالياً.</p>
      </div>
    `;
    return;
  }

  host.innerHTML = docs.map(doc => {
    const a = doc.data();

    return `
      <article class="public-announcement-card">
        <div class="public-announcement-top">
          <span class="announcement-icon">📢</span>
          <span class="announcement-label">إعلان الإدارة</span>
        </div>

        <h3>${esc(a.title || "إعلان جديد")}</h3>

        <p class="announcement-body">${esc(a.body || "")}</p>

        <div class="announcement-footer">
          <small>🕒 ${esc(formatAnnouncementDate(a.createdAt))}</small>

          <button
            type="button"
            class="primary announcement-register-button"
            data-register="true">
            إنشاء حساب والاطلاع على النتيجة
          </button>
        </div>
      </article>
    `;
  }).join("");
}

function watchPublicAnnouncements() {
  const host = $("publicAnnouncementsList");
  if (!host) return;

  if (publicAnnouncementsUnsubscribe) {
    publicAnnouncementsUnsubscribe();
  }

  publicAnnouncementsUnsubscribe = db
    .collection("announcements")
    .where("active", "==", true)
    .onSnapshot(snapshot => {

      const docs = snapshot.docs.slice().sort((a, b) => {
        const av = a.data().createdAt;
        const bv = b.data().createdAt;

        const at = av && typeof av.toMillis === "function"
          ? av.toMillis()
          : 0;

        const bt = bv && typeof bv.toMillis === "function"
          ? bv.toMillis()
          : 0;

        return bt - at;
      });

      renderPublicAnnouncements(docs);

    }, error => {
      console.error("Public announcements error:", error);

      host.innerHTML = `
        <p class="message">
          تعذر تحميل الإعلانات. تحقق من صلاحيات Firestore.
        </p>
      `;
    });
}

watchPublicAnnouncements();

if ($("publicAnnouncementsList")) {
  $("publicAnnouncementsList").addEventListener("click", event => {
    const button = event.target.closest("[data-register]");
    if (!button) return;

    setLoginMode("student");

    $("registerArea").classList.remove("hidden");

    $("registerNumber").focus();

    $("registerArea").scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  });
}

/* =========================================================
   Announcement Listeners
========================================================= */

function stopAnnouncementListeners() {
  if (studentAnnouncementsUnsubscribe) {
    studentAnnouncementsUnsubscribe();
    studentAnnouncementsUnsubscribe = null;
  }

  if (adminAnnouncementsUnsubscribe) {
    adminAnnouncementsUnsubscribe();
    adminAnnouncementsUnsubscribe = null;
  }
}

function renderStudentAnnouncements(docs) {
  const host = $("studentAnnouncements");
  if (!host) return;

  if (!docs.length) {
    host.innerHTML = '<p class="muted">لا توجد إعلانات جديدة حالياً.</p>';
    return;
  }

  host.innerHTML = docs.map(doc => {
    const a = doc.data();

    return `
      <article class="announcement-item"
        style="padding:14px 0;border-bottom:1px solid #e8e0d8">

        <h3>${esc(a.title || "إعلان")}</h3>

        <p style="white-space:pre-wrap">${esc(a.body || "")}</p>

        <small class="muted">
          ${esc(formatAnnouncementDate(a.createdAt))}
        </small>
      </article>
    `;
  }).join("");
}

function watchStudentAnnouncements() {
  const host = $("studentAnnouncements");
  if (!host) return;

  if (studentAnnouncementsUnsubscribe) {
    studentAnnouncementsUnsubscribe();
  }

  studentAnnouncementsUnsubscribe = db
    .collection("announcements")
    .where("active", "==", true)
    .onSnapshot(snapshot => {

      const docs = snapshot.docs.slice().sort((a, b) => {
        const av = a.data().createdAt;
        const bv = b.data().createdAt;

        const at = av && typeof av.toMillis === "function"
          ? av.toMillis()
          : 0;

        const bt = bv && typeof bv.toMillis === "function"
          ? bv.toMillis()
          : 0;

        return bt - at;
      });

      renderStudentAnnouncements(docs);

    }, error => {
      console.error("Student announcements error:", error);

      host.innerHTML = `
        <p class="message">
          تعذر تحميل الإعلانات. تحقق من قواعد Firestore.
        </p>
      `;
    });
}

/* =========================================================
   Admin Announcements
========================================================= */

function renderAdminAnnouncements(docs) {
  const host = $("adminAnnouncements");
  if (!host) return;

  if (!docs.length) {
    host.innerHTML = '<p class="muted">لم يتم نشر أي إعلانات بعد.</p>';
    return;
  }

  host.innerHTML = docs.map(doc => {
    const a = doc.data();

    return `
      <article class="announcement-item"
        style="padding:14px 0;border-bottom:1px solid #e8e0d8">

        <div style="
          display:flex;
          gap:12px;
          justify-content:space-between;
          align-items:flex-start;
          flex-wrap:wrap">

          <div style="flex:1;min-width:180px">
            <h3>${esc(a.title || "إعلان")}</h3>

            <p style="white-space:pre-wrap">
              ${esc(a.body || "")}
            </p>

            <small class="muted">
              ${esc(formatAnnouncementDate(a.createdAt))}
            </small>
          </div>

          <button
            type="button"
            class="outline delete-announcement"
            data-id="${esc(doc.id)}">
            حذف
          </button>

        </div>
      </article>
    `;
  }).join("");
}

function watchAdminAnnouncements() {
  const host = $("adminAnnouncements");
  if (!host) return;

  if (adminAnnouncementsUnsubscribe) {
    adminAnnouncementsUnsubscribe();
  }

  adminAnnouncementsUnsubscribe = db
    .collection("announcements")
    .onSnapshot(snapshot => {

      const docs = snapshot.docs.slice().sort((a, b) => {
        const av = a.data().createdAt;
        const bv = b.data().createdAt;

        const at = av && typeof av.toMillis === "function"
          ? av.toMillis()
          : 0;

        const bt = bv && typeof bv.toMillis === "function"
          ? bv.toMillis()
          : 0;

        return bt - at;
      });

      renderAdminAnnouncements(docs);

    }, error => {
      console.error("Admin announcements error:", error);

      host.innerHTML = `
        <p class="message">تعذر تحميل قائمة الإعلانات.</p>
      `;
    });
}

/* =========================================================
   Publish Announcement
========================================================= */

if ($("announcementForm")) {
  $("announcementForm").addEventListener("submit", async event => {
    event.preventDefault();

    const title = $("announcementTitle").value.trim();
    const body = $("announcementBody").value.trim();
    const button = $("publishAnnouncementButton");

    if (!title || !body) {
      return message(
        "announcementAdminMessage",
        "أدخل عنوان الإعلان ونصه."
      );
    }

    if (!auth.currentUser) {
      return message(
        "announcementAdminMessage",
        "سجّل دخول المشرف أولاً."
      );
    }

    button.disabled = true;

    message("announcementAdminMessage", "جارٍ نشر الإعلان...");

    try {
      const role = await getUserRole(auth.currentUser.uid);

      if (role !== "admin") {
        throw new Error("نشر الإعلانات متاح للمشرف فقط.");
      }

      const announcementRef = await db
        .collection("announcements")
        .add({
          title,
          body,
          active: true,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          createdBy: auth.currentUser.uid
        });

      let pushMessage = "";

      try {
        await sendAnnouncementPush(
          announcementRef.id,
          title,
          body
        );

        pushMessage = " وتم إرسال طلب إشعار الهاتف.";

      } catch (pushError) {
        console.error("FCM announcement error:", pushError);

        pushMessage =
          " لكن تعذر إرسال طلب إشعار الهاتف: " +
          (pushError.message || pushError);
      }

      $("announcementForm").reset();

      message(
        "announcementAdminMessage",
        "تم نشر الإعلان بنجاح، وسيظهر في صفحة تسجيل الدخول لجميع الزوار." +
          pushMessage +
          " تحقق من سجل Executions في Apps Script لتأكيد وصول FCM.",
        true
      );

    } catch (error) {
      console.error("Publish announcement error:", error);

      message(
        "announcementAdminMessage",
        "تعذر نشر الإعلان: " + (error.message || error)
      );

    } finally {
      button.disabled = false;
    }
  });
}

/* =========================================================
   Delete Announcement
========================================================= */

if ($("adminAnnouncements")) {
  $("adminAnnouncements").addEventListener("click", async event => {
    const button = event.target.closest(".delete-announcement");
    if (!button) return;

    const id = button.dataset.id;

    if (!id || !confirm("هل تريد حذف هذا الإعلان؟")) return;

    try {
      const role = await getUserRole(auth.currentUser.uid);

      if (role !== "admin") {
        throw new Error("هذه العملية متاحة للمشرف فقط.");
      }

      await db.collection("announcements").doc(id).delete();

      message(
        "announcementAdminMessage",
        "تم حذف الإعلان.",
        true
      );

    } catch (error) {
      console.error("Delete announcement error:", error);

      message(
        "announcementAdminMessage",
        "تعذر حذف الإعلان: " + (error.message || error)
      );
    }
  });
}

/* =========================================================
   Route User
========================================================= */

async function routeUser(user) {
  const role = await getUserRole(user.uid);

  if (role === "admin") {
    if (studentAnnouncementsUnsubscribe) {
      studentAnnouncementsUnsubscribe();
      studentAnnouncementsUnsubscribe = null;
    }

    show("adminView");

    watchAdminAnnouncements();

    await loadStudents();

    return;
  }

  const doc = await db
    .collection("students")
    .doc(user.uid)
    .get();

  if (!doc.exists || doc.data().active !== true) {
    await auth.signOut();

    show("authView");

    message(
      "authMessage",
      "هذا الحساب غير مرتبط بطالب معتمد."
    );

    return;
  }

  const student = doc.data();

  currentStudentId = student.studentNumber;

  $("studentName").textContent = "مرحباً، " + student.name;

  $("studentMeta").textContent =
    `الرقم الجامعي: ${student.studentNumber} · ${student.department || ""}`;

  show("studentView");

  if (adminAnnouncementsUnsubscribe) {
    adminAnnouncementsUnsubscribe();
    adminAnnouncementsUnsubscribe = null;
  }

  // الإعلانات العامة تظهر قبل تسجيل الدخول.
  // لا يتم تشغيل قائمة إعلانات منفصلة داخل صفحة النتيجة.

  await loadOwnResult(student);
}

/* =========================================================
   Course Failure Detection
========================================================= */

function isCourseFailed(course) {
  const label = String(
    course.gradeLabel || course.grade || ""
  ).trim().toUpperCase();

  if (course.failed === true) return true;

  if (["F", "F+", "راسب", "رسوب", "محروم"].includes(label)) {
    return true;
  }

  if (
    course.grade !== null &&
    course.grade !== undefined &&
    course.grade !== "" &&
    Number.isFinite(Number(course.grade))
  ) {
    return Number(course.grade) < 50;
  }

  return false;
}

/* =========================================================
   Student Result Display
   Decision: محجوب / ناجح / ملحق
========================================================= */

async function loadOwnResult(student) {
  const host = $("studentResult");

  host.innerHTML = `
    <p class="muted">جارٍ تحميل النتيجة...</p>
  `;

  const snap = await db
    .collection("results")
    .doc(student.studentNumber)
    .get();

  if (!snap.exists) {
    host.innerHTML = `
      <div class="panel">
        <h2>لا توجد نتيجة منشورة حالياً</h2>
      </div>
    `;
    return;
  }

  const r = snap.data();

  const blocked =
    r.blocked === true ||
    String(r.decision || "").trim() === "محجوب" ||
    String(r.status || "").trim() === "محجوب";

  if (blocked) {
    host.innerHTML = `
      <div class="blocked-box">
        <div class="blocked-icon">🔒</div>
        <h2>يرجى مراجعة الإدارة</h2>
        <p class="muted">
          لا يمكن عرض النتيجة حالياً.
          يرجى مراجعة إدارة الكلية.
        </p>
      </div>
    `;
    return;
  }

  const courses = Array.isArray(r.courses)
    ? r.courses
    : [];

  const failed = courses.filter(isCourseFailed);

  const decision = String(r.decision || "").trim() ||
    (failed.length ? "ملحق" : "ناجح");

  const failedNames = failed
    .map(c => c.name)
    .filter(Boolean);

  const failedText = failedNames.length
    ? ` (${failedNames.map(esc).join("، ")})`
    : "";

  const courseRows = courses.length ? `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>المقرر</th>
            <th>التقدير</th>
            <th>الدرجة</th>
            <th>الحالة</th>
          </tr>
        </thead>
        <tbody>
          ${courses.map(c => {
            const failedCourse = isCourseFailed(c);

            const gradeDisplay = c.gradeLabel ||
              (c.grade !== null && c.grade !== undefined
                ? c.grade
                : "—");

            const numeric = c.grade !== null &&
              c.grade !== undefined
                ? c.grade
                : "—";

            return `
              <tr>
                <td>${esc(c.name)}</td>
                <td>${esc(gradeDisplay)}</td>
                <td>${esc(numeric)}</td>
                <td class="${failedCourse ? "danger" : "success"}">
                  ${failedCourse ? "ملحق" : "ناجح"}
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  ` : `
    <p class="muted">لا توجد تفاصيل مقررات.</p>
  `;

  host.innerHTML = `
    <h2>النتيجة الدراسية</h2>

    <div class="result-grid">

      <div class="metric">
        <small>السنة الدراسية</small>
        <b>${esc(r.academicYear || "—")}</b>
      </div>

      <div class="metric">
        <small>الفصل الدراسي</small>
        <b>${esc(r.semester || "—")}</b>
      </div>

      <div class="metric">
        <small>المجموع</small>
        <b>${esc(r.total ?? "—")}</b>
      </div>

      <div class="metric">
        <small>المعدل</small>
        <b>${esc(r.gpa || "—")}</b>
      </div>

      <div class="metric">
        <small>القرار</small>
        <b class="${decision === "ملحق" ? "danger" : "success"}">
          ${esc(decision)}${decision === "ملحق" ? failedText : ""}
        </b>
      </div>

    </div>

    ${courseRows}

    <p class="muted">
      آخر تحديث:
      ${
        r.updatedAt && typeof r.updatedAt.toDate === "function"
          ? r.updatedAt.toDate().toLocaleString("ar")
          : "غير محدد"
      }
    </p>
  `;
}

/* =========================================================
   Logout
========================================================= */

$("logoutStudent").onclick = () => auth.signOut();
$("logoutAdmin").onclick = () => auth.signOut();

/* =========================================================
   Auth State
========================================================= */

auth.onAuthStateChanged(async user => {
  if (!user) {
    stopAnnouncementListeners();
    show("authView");
    return;
  }

  try {
    await routeUser(user);
  } catch (e) {
    console.error(e);

    show("authView");

    message(
      "authMessage",
      "تعذر تحميل بيانات الحساب: " + (e.message || e)
    );
  }
});

/* =========================================================
   Excel Headers
========================================================= */

function normalizeHeader(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[أإآ]/g, "ا");
}

const headerAliases = {
  studentId: [
    "رقم الطالب",
    "الرقم الجامعي",
    "studentId",
    "studentNumber"
  ],

  name: ["اسم الطالب", "name"],

  department: ["التخصص", "القسم", "department"],

  academicYear: [
    "السنة الدراسية",
    "العام الدراسي",
    "academicYear"
  ],

  semester: [
    "الفصل الدراسي",
    "الفصل",
    "semester"
  ],

  total: ["المجموع", "total"],

  gpa: ["المعدل", "gpa"],

  status: ["الحالة", "status"],

  decision: ["القرار", "decision"]
};

function findColumn(headers, field) {
  const aliases = headerAliases[field].map(normalizeHeader);

  return headers.findIndex(h =>
    aliases.includes(normalizeHeader(h))
  );
}

function cellValue(row, index) {
  return index >= 0
    ? String(row[index] ?? "").trim()
    : "";
}

/* =========================================================
   Normalize Excel Decision
========================================================= */

function normalizeDecision(value, failedCourses) {
  const decision = String(value ?? "")
    .trim()
    .replace(/\s+/g, "");

  if (decision === "محجوب") return "محجوب";
  if (decision === "ناجح") return "ناجح";
  if (decision === "ملحق") return "ملحق";

  return failedCourses.length ? "ملحق" : "ناجح";
}

/* =========================================================
   Parse Course Grades
========================================================= */

function parseCourseGrade(value) {
  const raw = String(value ?? "").trim();

  if (!raw) return null;

  const normalized = raw.toUpperCase();
  const numeric = Number(raw);

  const isNumeric =
    raw !== "" && Number.isFinite(numeric);

  const failedLabels = [
    "F",
    "F+",
    "راسب",
    "رسوب",
    "محروم"
  ];

  return {
    grade: isNumeric ? numeric : null,
    gradeLabel: raw,
    failed:
      failedLabels.includes(normalized) ||
      (isNumeric && numeric < 50)
  };
}

/* =========================================================
   Read Excel File
========================================================= */

$("excelFile").addEventListener("change", async e => {
  parsedRows = [];

  const file = e.target.files[0];

  if (!file) return;

  try {
    const data = await file.arrayBuffer();

    const wb = XLSX.read(data, {
      type: "array"
    });

    const sheet = wb.Sheets[wb.SheetNames[0]];

    const matrix = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      defval: "",
      raw: false
    });

    if (matrix.length < 2) {
      throw new Error("ملف Excel فارغ أو لا يحتوي على بيانات.");
    }

    const headers = matrix[0].map(h =>
      String(h ?? "").trim()
    );

    const indexes = {};

    Object.keys(headerAliases).forEach(field => {
      indexes[field] = findColumn(headers, field);
    });

    const required = [
      "studentId",
      "name",
      "department"
    ];

    const missing = required.filter(f => indexes[f] < 0);

    if (missing.length) {
      const names = {
        studentId: "رقم الطالب",
        name: "اسم الطالب",
        department: "التخصص"
      };

      throw new Error(
        "الأعمدة الأساسية الناقصة: " +
        missing.map(f => names[f]).join("، ")
      );
    }

    const knownIndexes = new Set(
      Object.values(indexes).filter(i => i >= 0)
    );

    const courseColumns = headers
      .map((name, index) => ({ name, index }))
      .filter(c => c.name && !knownIndexes.has(c.index));

    if (!courseColumns.length) {
      throw new Error("لم يتم العثور على أعمدة المقررات.");
    }

    parsedRows = matrix.slice(1)
      .filter(row =>
        row.some(cell => String(cell ?? "").trim() !== "")
      )
      .map(row => {

        const courses = courseColumns
          .map(col => {
            const raw = String(row[col.index] ?? "").trim();

            if (!raw) return null;

            const parsed = parseCourseGrade(raw);

            return {
              name: col.name,
              grade: parsed.grade,
              gradeLabel: parsed.gradeLabel,
              failed: parsed.failed
            };
          })
          .filter(Boolean);

        const totalText = cellValue(row, indexes.total);

        const total = totalText === ""
          ? null
          : Number(totalText);

        const failedCourses = courses.filter(c => c.failed);

        const decision = normalizeDecision(
          cellValue(row, indexes.decision),
          failedCourses
        );

        return {
          studentId: cleanId(
            cellValue(row, indexes.studentId)
          ),

          name: cellValue(row, indexes.name),

          department: cellValue(row, indexes.department),

          academicYear: cellValue(row, indexes.academicYear),

          semester: cellValue(row, indexes.semester),

          total,

          gpa: cellValue(row, indexes.gpa),

          status: decision,

          decision: decision,

          blocked: decision === "محجوب",

          courses
        };
      });

    if (!parsedRows.length) {
      throw new Error("لا توجد سجلات طلاب.");
    }

    for (const r of parsedRows) {

      if (!r.studentId || !r.name || !r.department) {
        throw new Error(
          "تأكد من وجود رقم الطالب والاسم والتخصص لكل طالب."
        );
      }

      if (!/^[0-9A-Za-z_-]{3,30}$/.test(r.studentId)) {
        throw new Error(
          `الرقم الجامعي غير صالح: ${r.studentId}`
        );
      }

      if (r.total !== null && !Number.isFinite(r.total)) {
        throw new Error(
          `المجموع غير صحيح للطالب ${r.studentId}.`
        );
      }

      if (!r.courses.length) {
        throw new Error(
          `لا توجد تقديرات مقررات للطالب ${r.studentId}.`
        );
      }
    }

    const ids = parsedRows.map(r => r.studentId);

    if (new Set(ids).size !== ids.length) {
      throw new Error("يوجد رقم جامعي مكرر داخل الملف.");
    }

    renderPreview(parsedRows);

    message(
      "importMessage",
      `تمت قراءة ${parsedRows.length} طالباً بنجاح.`,
      true
    );

  } catch (err) {
    console.error(err);

    parsedRows = [];

    message(
      "importMessage",
      err.message || "حدث خطأ أثناء قراءة الملف."
    );
  }
});

/* =========================================================
   Excel Preview
========================================================= */

function renderPreview(rows) {
  $("previewWrap").classList.remove("hidden");

  const first = rows[0];

  const cols = [
    { key: "studentId", label: "رقم الطالب" },
    { key: "name", label: "اسم الطالب" },
    { key: "department", label: "التخصص" },
    { key: "academicYear", label: "السنة الدراسية" },
    { key: "semester", label: "الفصل الدراسي" },
    { key: "total", label: "المجموع" },
    { key: "gpa", label: "المعدل" },
    ...first.courses.map(c => ({
      key: "course:" + c.name,
      label: c.name
    })),
    { key: "decision", label: "القرار" }
  ];

  $("previewTable").innerHTML = `
    <thead>
      <tr>
        ${cols.map(c => `<th>${esc(c.label)}</th>`).join("")}
      </tr>
    </thead>

    <tbody>
      ${rows.slice(0, 10).map(r => `
        <tr>
          ${cols.map(c => {
            let value;

            if (c.key.startsWith("course:")) {
              const name = c.key.slice(7);
              const course = r.courses.find(x => x.name === name);
              value = course ? course.gradeLabel : "";
            } else {
              value = r[c.key] ?? "";
            }

            return `<td>${esc(value)}</td>`;
          }).join("")}
        </tr>
      `).join("")}
    </tbody>
  `;
}

/* =========================================================
   Import Excel to Firestore
   200 students = 400 writes per batch.
   Decision controls result visibility.
========================================================= */

$("importButton").onclick = async () => {

  if (!parsedRows.length) {
    return message(
      "importMessage",
      "اختر ملف Excel صالحاً أولاً."
    );
  }

  if (!auth.currentUser) {
    return message(
      "importMessage",
      "يجب تسجيل دخول المدير أولاً."
    );
  }

  $("importButton").disabled = true;

  try {

    const role = await getUserRole(auth.currentUser.uid);

    if (role !== "admin") {
      throw new Error("هذه العملية متاحة للمدير فقط.");
    }

    if (!confirm(
      `سيتم استيراد أو تحديث ${parsedRows.length} طالباً ونتائجهم. هل تريد المتابعة؟`
    )) {
      return;
    }

    let processed = 0;

    for (
      let start = 0;
      start < parsedRows.length;
      start += 200
    ) {

      const part = parsedRows.slice(start, start + 200);
      const batch = db.batch();

      for (const r of part) {

        const enrollmentRef = db
          .collection("enrollments")
          .doc(r.studentId);

        const resultRef = db
          .collection("results")
          .doc(r.studentId);

        const blocked = r.decision === "محجوب";

        const failedCourses = r.courses.filter(c => c.failed);

        batch.set(enrollmentRef, {
          studentNumber: r.studentId,
          name: r.name,
          department: r.department,
          academicYear: r.academicYear,
          semester: r.semester,

          active: true

        }, { merge: true });

        batch.set(resultRef, {
          studentNumber: r.studentId,
          name: r.name,
          department: r.department,

          academicYear: r.academicYear,
          semester: r.semester,

          total: r.total,
          gpa: r.gpa,

          status: r.decision,
          decision: r.decision,

          blocked: blocked,

          courses: r.courses,

          published: true

        }, { merge: true });
      }

      await batch.commit();

      processed += part.length;

      message(
        "importMessage",
        `جارٍ الاستيراد... ${processed} من ${parsedRows.length}`
      );
    }

    message(
      "importMessage",
      `اكتمل الاستيراد بنجاح. عدد الطلاب: ${processed}`,
      true
    );

    parsedRows = [];

    $("excelFile").value = "";
    $("previewWrap").classList.add("hidden");

    await loadStudents();

  } catch (err) {

    console.error("Import error:", err);

    let reason = err.message || String(err);

    if (err.code === "permission-denied") {
      reason =
        "تم رفض الكتابة. تحقق من صلاحيات المدير وقواعد Firestore.";
    }

    message(
      "importMessage",
      "فشل الاستيراد: " + reason
    );

  } finally {

    $("importButton").disabled = false;

  }
};

/* =========================================================
   Load Enrolled Students
========================================================= */

async function loadStudents() {
  const body = $("studentsTable");

  body.innerHTML = `
    <tr>
      <td colspan="6">جارٍ التحميل...</td>
    </tr>
  `;

  try {

    const snap = await db
      .collection("enrollments")
      .orderBy("studentNumber")
      .limit(500)
      .get();

    if (snap.empty) {
      body.innerHTML = `
        <tr>
          <td colspan="6">لا توجد بيانات.</td>
        </tr>
      `;
      return;
    }

    body.innerHTML = snap.docs.map(d => {
      const s = d.data();

      return `
        <tr>
          <td>${esc(s.studentNumber)}</td>
          <td>${esc(s.name)}</td>
          <td>${esc(s.department)}</td>
          <td>${esc(s.semester || "—")}</td>
          <td>${s.active === false ? "غير نشط" : "نشط"}</td>
          <td>${s.claimedBy ? "تم إنشاء الحساب" : "لم يسجل بعد"}</td>
        </tr>
      `;
    }).join("");

  } catch (e) {

    console.error(e);

    body.innerHTML = `
      <tr>
        <td colspan="6">
          تعذر تحميل البيانات: ${esc(e.message)}
        </td>
      </tr>
    `;
  }
}

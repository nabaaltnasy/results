
/* =========================================================
   Student Results PRO
   Firebase Authentication + Firestore
   Excel Import + Announcements + Apps Script Push
   No Cloud Functions
========================================================= */

const $ = id => document.getElementById(id);

let parsedRows = [];
let currentStudentId = null;
let loginMode = "student";
let editingAnnouncementId = null;
let announcementsUnsubscribe = null;

/*
  ضع رابط Web App الكامل المنشور من Google Apps Script هنا.
  يجب أن ينتهي الرابط بـ /exec
*/
const ANNOUNCEMENT_PUSH_ENDPOINT =
  "https://script.google.com/macros/s/ضع_معرف_النشر_هنا/exec";


/* =========================================================
   الإشعارات
========================================================= */

async function sendAnnouncementPush(announcementId, title, body, type) {

  if (!ANNOUNCEMENT_PUSH_ENDPOINT.startsWith(
    "https://script.google.com/macros/s/"
  ) || !ANNOUNCEMENT_PUSH_ENDPOINT.endsWith("/exec")) {
    throw new Error("ضع رابط Google Apps Script المنشور كاملاً.");
  }

  if (!auth.currentUser) {
    throw new Error("انتهت جلسة الإدارة. سجّل الدخول مرة أخرى.");
  }

  const idToken = await auth.currentUser.getIdToken(true);

  const payload = {
    idToken,
    announcementId: String(announcementId),
    title: String(title).slice(0, 120),
    body: String(body).slice(0, 1000),
    type: String(type || "info"),
    notificationKey:
      String(announcementId) + "_" +
      Date.now() + "_" +
      Math.random().toString(36).slice(2, 10)
  };

  /*
    تنبيه:
    no-cors لا يسمح بقراءة استجابة Apps Script.
    نجاح fetch لا يثبت أن FCM أرسل الإشعار فعلياً.
    تحقق من سجل Executions في Apps Script.
  */

  await fetch(ANNOUNCEMENT_PUSH_ENDPOINT, {
    method: "POST",
    mode: "no-cors",
    headers: {
      "Content-Type": "text/plain;charset=utf-8"
    },
    body: JSON.stringify(payload)
  });
}


/* =========================================================
   Firebase Google Provider
========================================================= */

const googleProvider = new firebase.auth.GoogleAuthProvider();

googleProvider.setCustomParameters({
  prompt: "select_account"
});


/* =========================================================
   واجهة المستخدم
========================================================= */

function show(view) {

  ["authView", "studentView", "adminView"].forEach(id => {
    $(id).classList.toggle("hidden", id !== view);
  });
}

function message(id, text, good = false) {

  $(id).textContent = text;

  $(id).className =
    "message " + (good ? "success" : "");
}

function cleanId(value) {

  return String(value ?? "")
    .trim()
    .replace(/\.0$/, "");
}

function esc(value) {

  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
}


/* =========================================================
   تسجيل الدخول
========================================================= */

function setLoginMode(mode) {

  loginMode = mode;

  const isAdmin = mode === "admin";

  $("adminLoginFields").classList.toggle("hidden", !isAdmin);
  $("googleLoginButton").classList.toggle("hidden", isAdmin);

  $("identityLabel").textContent =
    "البريد الإلكتروني للمدير";

  $("loginHint").textContent = isAdmin
    ? "دخول المسؤول باستخدام البريد الإلكتروني وكلمة المرور"
    : "سجّل الدخول بحساب Google، وسيتم مطابقة اسمك الكامل مع سجل الطلاب المستورد من Excel.";

  $("studentMode").classList.toggle("active", !isAdmin);
  $("adminMode").classList.toggle("active", isAdmin);

  $("studentMode").setAttribute("aria-pressed", String(!isAdmin));
  $("adminMode").setAttribute("aria-pressed", String(isAdmin));

  message("authMessage", "");
}

$("studentMode").addEventListener("click", () => {
  setLoginMode("student");
});

$("adminMode").addEventListener("click", () => {
  setLoginMode("admin");
});


/* =========================================================
   دخول المدير
========================================================= */

$("loginForm").addEventListener("submit", async e => {

  e.preventDefault();

  if (loginMode !== "admin") return;

  const email = String($("adminEmail").value || "").trim();
  const password = $("adminPassword").value;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return message(
      "authMessage",
      "أدخل بريداً إلكترونياً صحيحاً للمدير."
    );
  }

  message("authMessage", "جارٍ التحقق من حساب الإدارة...");

  try {

    await auth.signInWithEmailAndPassword(email, password);

    const role = await getUserRole(auth.currentUser.uid);

    if (role !== "admin") {

      await auth.signOut();

      return message(
        "authMessage",
        "هذا الحساب غير مسجل كمدير. تحقق من مستند roles."
      );
    }

    await routeUser(auth.currentUser);

  } catch (err) {

    message(
      "authMessage",
      err.code === "auth/invalid-credential"
        ? "بيانات دخول الإدارة غير صحيحة."
        : (err.message || "تعذر تسجيل الدخول.")
    );
  }
});


/* =========================================================
   دخول الطالب باستخدام Google
========================================================= */

$("googleLoginButton").addEventListener("click", async () => {

  message(
    "authMessage",
    "جارٍ فتح تسجيل الدخول بواسطة Google..."
  );

  try {

    await auth.signInWithPopup(googleProvider);

  } catch (err) {

    const msg =
      err.code === "auth/popup-closed-by-user"
        ? "تم إغلاق نافذة تسجيل الدخول."
        : err.code === "auth/unauthorized-domain"
          ? "يجب إضافة نطاق الموقع إلى Authorized domains في Firebase Authentication."
          : (err.message || "تعذر تسجيل الدخول بواسطة Google.");

    message("authMessage", msg);
  }
});


/* =========================================================
   صلاحيات المستخدم
========================================================= */

async function getUserRole(uid) {

  const roleDoc = await db
    .collection("roles")
    .doc(uid)
    .get();

  return roleDoc.exists
    ? String(roleDoc.data().role || "").toLowerCase()
    : "student";
}


/* =========================================================
   توجيه المستخدم
========================================================= */

async function routeUser(user) {

  const role = await getUserRole(user.uid);

  if (role === "admin") {

    show("adminView");

    await loadStudents();
    await loadAdminAnnouncements();

    return;
  }

  let doc = await db
    .collection("students")
    .doc(user.uid)
    .get();

  /*
    إذا كان ملف الطالب موجوداً لكنه غير نشط،
    لا نحاول إنشاء ملف جديد أو إعادة ربطه.
  */

  if (doc.exists && doc.data().active !== true) {

    await auth.signOut();

    show("authView");

    message(
      "authMessage",
      "حساب الطالب غير نشط. يرجى مراجعة الإدارة."
    );

    return;
  }

  /*
    إذا لم يوجد ملف طالب، نحاول ربط حساب Google.
  */

  if (!doc.exists) {

    try {

      await claimStudentAccount(user);

      doc = await db
        .collection("students")
        .doc(user.uid)
        .get();

    } catch (err) {

      console.error("Student account error:", err);

      await auth.signOut();

      show("authView");

      message("authMessage", friendlyError(err));

      return;
    }
  }

  if (!doc.exists || doc.data().active !== true) {

    await auth.signOut();

    show("authView");

    message(
      "authMessage",
      "هذا الحساب غير مرتبط بسجل طالب معتمد."
    );

    return;
  }

  const student = doc.data();

  currentStudentId = student.studentNumber;

  $("studentName").textContent =
    "مرحباً، " + student.name;

  $("studentMeta").textContent =
    `الرقم الجامعي: ${student.studentNumber} · ${student.department || ""}`;

  await loadOwnResult(student);

  show("studentView");

  listenStudentAnnouncements();
}


/* =========================================================
   عرض نتيجة الطالب
========================================================= */

async function loadOwnResult(student) {

  const snap = await db
    .collection("results")
    .doc(student.studentNumber)
    .get();

  const host = $("studentResult");

  if (!snap.exists) {

    host.innerHTML =
      "<h2>لا توجد نتيجة منشورة حالياً</h2>";

    return;
  }

  const r = snap.data();

  if (
    String(r.status || "").trim() === "محجوب" ||
    r.blocked === true
  ) {

    host.innerHTML = `
      <div class="blocked-box">
        <div class="blocked-icon">🔒</div>
        <h2>قم بمراجعة الإدارة</h2>
        <p class="muted">
          نتيجتك محجوبة حالياً. يرجى مراجعة إدارة الكلية.
        </p>
      </div>
    `;

    return;
  }

  const courses = Array.isArray(r.courses)
    ? r.courses
    : [];

  const isCourseFailed = c =>
    c.failed === true ||
    (
      c.grade !== null &&
      c.grade !== undefined &&
      c.grade !== "" &&
      Number(c.grade) < 50
    ) ||
    /^(f|f\+|راسب|رسوب|محروم)$/i.test(
      String(c.gradeLabel || c.grade || "").trim()
    );

  const failed = courses.filter(isCourseFailed);

  const decision = failed.length
    ? "ملحق"
    : (r.decision || "ناجح");

  const failedNames = failed
    .map(c => c.name)
    .filter(Boolean);

  const failedText = failedNames.length
    ? ` (${failedNames.map(esc).join("، ")})`
    : "";

  const courseRows = courses.length
    ? `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>المقرر</th>
              <th>التقدير / الدرجة</th>
              <th>الحالة</th>
            </tr>
          </thead>
          <tbody>
            ${courses.map(c => {

              const isFailed = isCourseFailed(c);

              return `
                <tr>
                  <td>${esc(c.name)}</td>
                  <td>${esc(c.gradeLabel || c.grade || "—")}</td>
                  <td class="${isFailed ? "danger" : "success"}">
                    ${isFailed ? "راسب" : "مجتاز"}
                  </td>
                </tr>
              `;

            }).join("")}
          </tbody>
        </table>
      </div>
    `
    : `
      <p class="muted">
        لا توجد تفاصيل مقررات مسجلة لهذه النتيجة.
      </p>
    `;

  host.innerHTML = `
    <h2>النتيجة الدراسية</h2>

    <div class="result-grid">

      <div class="metric">
        <small>السنة الدراسية</small>
        <b>${esc(r.academicYear)}</b>
      </div>

      <div class="metric">
        <small>الفصل الدراسي</small>
        <b>${esc(r.semester)}</b>
      </div>

      <div class="metric">
        <small>المجموع</small>
        <b>${esc(r.total)}</b>
      </div>

      <div class="metric">
        <small>المعدل</small>
        <b>${esc(r.gpa || "—")}</b>
      </div>

      <div class="metric">
        <small>النتيجة</small>
        <b class="${failed.length ? "danger" : "success"}">
          ${esc(decision)}${failedText}
        </b>
      </div>

    </div>

    ${courseRows}

    <p class="muted">
      آخر تحديث:
      ${r.updatedAt?.toDate
        ? r.updatedAt.toDate().toLocaleString("ar")
        : "—"}
    </p>
  `;
}


/* =========================================================
   تسجيل الخروج
========================================================= */

$("logoutStudent").onclick = () => auth.signOut();
$("logoutAdmin").onclick = () => auth.signOut();


/* =========================================================
   مراقبة حالة تسجيل الدخول
========================================================= */

auth.onAuthStateChanged(async user => {

  if (announcementsUnsubscribe) {
    announcementsUnsubscribe();
    announcementsUnsubscribe = null;
  }

  if (!user) {

    currentStudentId = null;

    show("authView");

    return;
  }

  try {

    await routeUser(user);

  } catch (e) {

    console.error("Authentication routing error:", e);

    await auth.signOut();

    show("authView");

    message(
      "authMessage",
      friendlyError(e)
    );
  }
});


/* =========================================================
   أعمدة Excel
========================================================= */

const HEADER_ALIASES = {

  studentId: [
    "رقم الطالب",
    "الرقم الجامعي",
    "studentId",
    "studentNumber"
  ],

  name: [
    "اسم الطالب",
    "name"
  ],

  department: [
    "التخصص",
    "القسم",
    "department"
  ],

  decision: [
    "القرار",
    "decision"
  ],

  password: [
    "كلمة المرور",
    "password"
  ],

  academicYear: [
    "السنة الدراسية",
    "academicYear"
  ],

  semester: [
    "الفصل الدراسي",
    "الفصل",
    "semester"
  ],

  total: [
    "المجموع",
    "total"
  ],

  gpa: [
    "المعدل",
    "gpa"
  ],

  status: [
    "الحالة",
    "status"
  ]
};

const normalizeHeader = v =>
  String(v ?? "").trim().toLowerCase();

function findColumn(headers, key) {

  const aliases =
    HEADER_ALIASES[key].map(normalizeHeader);

  return headers.find(h =>
    aliases.includes(normalizeHeader(h))
  );
}


/* =========================================================
   تحليل درجات المقررات
========================================================= */

function parseCourseGrade(value) {

  const raw = String(value ?? "").trim();

  if (!raw) return null;

  const numeric = Number(raw);

  if (Number.isFinite(numeric) && raw !== "") {

    if (numeric < 0 || numeric > 100) {

      throw new Error(
        `الدرجة ${raw} خارج النطاق 0 إلى 100.`
      );
    }

    return {
      grade: numeric,
      gradeLabel: raw,
      failed: numeric < 50
    };
  }

  const g = raw.toUpperCase().replace(/\s+/g, "");

  const failed = [
    "F",
    "F+",
    "راسب",
    "رسوب",
    "محروم"
  ].includes(g);

  return {
    grade: failed ? 0 : null,
    gradeLabel: raw,
    failed
  };
}


/* =========================================================
   قراءة ملف Excel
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

    const matrix = XLSX.utils.sheet_to_json(
      sheet,
      {
        header: 1,
        defval: "",
        raw: false
      }
    );

    if (matrix.length < 2) {
      throw new Error("الملف لا يحتوي على صفوف بيانات.");
    }

    const headers = matrix[0].map(h =>
      String(h ?? "").trim()
    );

    const columns = {};

    Object.keys(HEADER_ALIASES).forEach(k => {
      columns[k] = findColumn(headers, k);
    });

    const required = [
      "studentId",
      "name",
      "department",
      "decision"
    ];

    const missing = required.filter(k => !columns[k]);

    if (missing.length) {

      throw new Error(
        "الأعمدة الأساسية الناقصة: " +
        missing.map(k => HEADER_ALIASES[k][0]).join("، ")
      );
    }

    const reserved = new Set(
      Object.values(columns)
        .filter(Boolean)
        .map(normalizeHeader)
    );

    const courseColumns = headers.filter(h =>
      h && !reserved.has(normalizeHeader(h))
    );

    if (!courseColumns.length) {

      throw new Error(
        "لم يتم العثور على أعمدة مقررات."
      );
    }

    const cell = (row, key) =>
      columns[key]
        ? row[headers.indexOf(columns[key])]
        : "";

    parsedRows = matrix
      .slice(1)
      .filter(row =>
        row.some(v => String(v ?? "").trim() !== "")
      )
      .map(row => {

        const courses = courseColumns
          .map(courseName => {

            const value = row[headers.indexOf(courseName)];

            const parsed = parseCourseGrade(value);

            return parsed
              ? {
                  name: courseName,
                  ...parsed
                }
              : null;

          })
          .filter(Boolean);

        const totalValue = String(
          cell(row, "total") ?? ""
        ).trim();

        return {

          studentId: cleanId(cell(row, "studentId")),

          name: String(
            cell(row, "name")
          ).trim(),

          department: String(
            cell(row, "department")
          ).trim(),

          decision: String(
            cell(row, "decision")
          ).trim(),

          academicYear: String(
            cell(row, "academicYear")
          ).trim(),

          semester: String(
            cell(row, "semester")
          ).trim(),

          total: totalValue === ""
            ? null
            : Number(totalValue),

          gpa: String(
            cell(row, "gpa")
          ).trim(),

          status: String(
            cell(row, "status") || "نشط"
          ).trim(),

          courses
        };
      });

    if (!parsedRows.length) {
      throw new Error("الملف لا يحتوي على سجلات طلاب.");
    }

    if (
      parsedRows.some(r =>
        !r.studentId ||
        !r.name ||
        !r.department ||
        !r.decision ||
        !r.courses.length
      )
    ) {

      throw new Error(
        "تأكد من وجود رقم الطالب والاسم والتخصص والقرار ودرجة واحدة على الأقل لكل طالب."
      );
    }

    if (
      parsedRows.some(r =>
        r.total !== null &&
        !Number.isFinite(r.total)
      )
    ) {
      throw new Error("يوجد مجموع غير رقمي.");
    }

    const ids = parsedRows.map(r => r.studentId);

    if (new Set(ids).size !== ids.length) {
      throw new Error("يوجد رقم طالب مكرر داخل الملف.");
    }

    renderPreview(parsedRows);

    message(
      "importMessage",
      `تمت قراءة ${parsedRows.length} طالباً و${courseColumns.length} مقرراً. راجع المعاينة ثم اضغط استيراد.`,
      true
    );

  } catch (err) {

    parsedRows = [];

    message(
      "importMessage",
      err.message || "تعذر قراءة الملف."
    );
  }
});


/* =========================================================
   معاينة Excel
========================================================= */

function renderPreview(rows) {

  $("previewWrap").classList.remove("hidden");

  const courseNames = [
    ...new Set(
      rows.flatMap(r =>
        r.courses.map(c => c.name)
      )
    )
  ];

  const cols = [
    "studentId",
    "name",
    "department",
    ...courseNames,
    "decision"
  ];

  const labels = {
    studentId: "رقم الطالب",
    name: "اسم الطالب",
    department: "التخصص",
    decision: "القرار"
  };

  $("previewTable").innerHTML = `
    <thead>
      <tr>
        ${cols.map(c =>
          `<th>${esc(labels[c] || c)}</th>`
        ).join("")}
      </tr>
    </thead>

    <tbody>
      ${rows.slice(0, 10).map(r => `
        <tr>
          ${cols.map(c => `
            <td>
              ${esc(
                labels[c]
                  ? r[c]
                  : (
                      r.courses.find(x => x.name === c)
                        ?.gradeLabel || "—"
                    )
              )}
            </td>
          `).join("")}
        </tr>
      `).join("")}
    </tbody>
  `;
}


/* =========================================================
   SHA256
========================================================= */

async function sha256Hex(value) {

  if (!window.crypto?.subtle) {

    throw new Error(
      "يتطلب ربط الاسم موقعاً آمناً يعمل عبر HTTPS."
    );
  }

  const bytes = new TextEncoder().encode(value);

  const digest = await crypto.subtle.digest(
    "SHA-256",
    bytes
  );

  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}


/* =========================================================
   توحيد أسماء الطلاب
========================================================= */

function normalizeStudentName(value) {

  return String(value || "")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}


/* =========================================================
   رسائل الأخطاء
========================================================= */

function friendlyError(err) {

  const code = String(err?.code || "");

  if (code.includes("permission-denied")) {

    return "رفضت قواعد Firestore العملية. تحقق من القواعد وصلاحيات حساب المدير أو الطالب.";
  }

  if (code.includes("not-found")) {

    return err.message ||
      "لم نعثر على سجل مطابق لاسم حساب Google.";
  }

  if (code.includes("already-exists")) {

    return err.message ||
      "هذا السجل مرتبط بحساب آخر بالفعل.";
  }

  if (code.includes("failed-precondition")) {

    return err.message ||
      "تعذر إكمال العملية بسبب حالة غير صالحة.";
  }

  if (code.includes("unavailable")) {

    return "تعذر الاتصال بـ Firestore. تحقق من الإنترنت وحاول مجدداً.";
  }

  if (code.includes("unauthenticated")) {

    return "انتهت جلسة تسجيل الدخول. سجّل الدخول مرة أخرى.";
  }

  return err?.message ||
    String(err || "حدث خطأ غير معروف.");
}


/* =========================================================
   ربط حساب الطالب بسجل Excel
========================================================= */

async function claimStudentAccount(user) {

  const providerIds = (user.providerData || [])
    .map(p => p.providerId);

  if (!providerIds.includes("google.com")) {

    throw new Error(
      "يجب تسجيل الدخول باستخدام Google."
    );
  }

  if (!user.emailVerified) {

    throw new Error(
      "يجب استخدام حساب Google ببريد موثّق."
    );
  }

  const fullName = String(
    user.displayName || ""
  ).trim();

  const normalizedName =
    normalizeStudentName(fullName);

  if (!normalizedName) {

    throw new Error(
      "لم نتمكن من قراءة الاسم الكامل من حساب Google."
    );
  }

  const nameKey = await sha256Hex(normalizedName);

  const indexRef = db
    .collection("studentNameIndex")
    .doc(nameKey);

  const studentRef = db
    .collection("students")
    .doc(user.uid);

  await db.runTransaction(async tx => {

    const indexSnap = await tx.get(indexRef);

    const studentSnap = await tx.get(studentRef);

    if (!indexSnap.exists) {

      throw new Error(
        `لم نعثر على الاسم «${fullName}» في بيانات الطلاب المستوردة. تأكد من مطابقة اسم حساب Google للاسم في Excel.`
      );
    }

    if (studentSnap.exists) {

      throw new Error(
        "يوجد ملف طالب لهذا الحساب بالفعل. يرجى مراجعة الإدارة."
      );
    }

    const index = indexSnap.data();

    if (index.ambiguous === true) {

      throw new Error(
        "هذا الاسم موجود لأكثر من طالب. يجب على الإدارة معالجة تشابه الأسماء."
      );
    }

    if (index.active === false) {

      throw new Error(
        "هذا السجل غير نشط. يرجى مراجعة الإدارة."
      );
    }

    if (index.linkedUid) {

      throw new Error(
        "هذا السجل مرتبط مسبقاً بحساب آخر."
      );
    }

    if (!index.studentNumber) {

      throw new Error(
        "سجل الطالب لا يحتوي على الرقم الجامعي."
      );
    }

    /*
      تحديث فهرس الاسم.
      القواعد تسمح بتحديث linkedUid و linkedAt فقط.
    */

    tx.update(indexRef, {

      linkedUid: user.uid,

      linkedAt:
        firebase.firestore.FieldValue.serverTimestamp()

    });

    /*
      إنشاء ملف الطالب.
      قواعد Firestore تتحقق باستخدام getAfter
      من أن الفهرس أصبح مرتبطاً بالحساب نفسه.
    */

    tx.set(studentRef, {

      uid: user.uid,

      studentNumber: index.studentNumber,

      name: fullName,

      department: index.department || "",

      academicYear: index.academicYear || "",

      semester: index.semester || "",

      active: true,

      email: user.email || "",

      provider: "google.com",

      nameKey,

      linkedAt:
        firebase.firestore.FieldValue.serverTimestamp(),

      updatedAt:
        firebase.firestore.FieldValue.serverTimestamp()

    });

  });
}


/* =========================================================
   استيراد Excel إلى Firestore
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
      "يجب تسجيل الدخول بحساب المدير."
    );
  }

  const role = await getUserRole(auth.currentUser.uid);

  if (role !== "admin") {

    return message(
      "importMessage",
      "هذه العملية متاحة للمدير فقط."
    );
  }

  if (!confirm(
    `سيتم استيراد/تحديث ${parsedRows.length} طالباً. هل تريد المتابعة؟`
  )) {
    return;
  }

  $("importButton").disabled = true;

  message(
    "importMessage",
    "جارٍ تجهيز بيانات الاستيراد..."
  );

  try {

    const nameGroups = new Map();

    for (const r of parsedRows) {

      const normalizedName =
        normalizeStudentName(r.name);

      if (!normalizedName) {

        throw new Error(
          `اسم غير صالح للطالب ${r.studentId}.`
        );
      }

      if (!nameGroups.has(normalizedName)) {

        nameGroups.set(normalizedName, []);
      }

      nameGroups.get(normalizedName).push(r);
    }

    const indexed = [];

    for (const r of parsedRows) {

      const normalizedName =
        normalizeStudentName(r.name);

      indexed.push({

        row: r,

        key: await sha256Hex(normalizedName),

        ambiguous:
          nameGroups.get(normalizedName).length > 1

      });
    }

    let imported = 0;

    const writtenNameKeys = new Set();

    /*
      كل طالب يحتاج مستندين.
      وفهرس الاسم مستند إضافي لكل اسم فريد.
      نستخدم 100 طالب في الدفعة لتجنب تجاوز حد 500 كتابة.
    */

    for (let i = 0; i < indexed.length; i += 100) {

      const batch = db.batch();

      const chunk = indexed.slice(i, i + 100);

      for (const item of chunk) {

        const r = item.row;

        const recordRef = db
          .collection("studentRecords")
          .doc(r.studentId);

        const resultRef = db
          .collection("results")
          .doc(r.studentId);

        const indexRef = db
          .collection("studentNameIndex")
          .doc(item.key);

        const failed = r.courses.some(c =>
          c.failed ||
          (c.grade !== null && c.grade < 50)
        );

        const record = {

          studentNumber: r.studentId,

          name: r.name,

          normalizedName:
            normalizeStudentName(r.name),

          department: r.department,

          academicYear: r.academicYear,

          semester: r.semester,

          status: r.status,

          active: r.status !== "غير نشط",

          updatedAt:
            firebase.firestore.FieldValue.serverTimestamp()

        };

        if (
          r.total !== null &&
          Number.isFinite(r.total)
        ) {
          record.total = r.total;
        }

        if (r.gpa) {
          record.gpa = r.gpa;
        }

        const result = {

          studentNumber: r.studentId,

          name: r.name,

          department: r.department,

          academicYear: r.academicYear,

          semester: r.semester,

          status: r.status,

          blocked: r.status === "محجوب",

          decision: failed
            ? "ملحق"
            : r.decision,

          courses: r.courses,

          published: true,

          updatedAt:
            firebase.firestore.FieldValue.serverTimestamp()

        };

        if (
          r.total !== null &&
          Number.isFinite(r.total)
        ) {
          result.total = r.total;
        }

        if (r.gpa) {
          result.gpa = r.gpa;
        }

        batch.set(
          recordRef,
          record,
          { merge: true }
        );

        batch.set(
          resultRef,
          result,
          { merge: true }
        );

        if (!writtenNameKeys.has(item.key)) {

          batch.set(indexRef, {

            studentNumber: r.studentId,

            department: r.department,

            academicYear: r.academicYear,

            semester: r.semester,

            ambiguous: item.ambiguous,

            active: r.status !== "غير نشط",

            /*
              يجب أن تكون null عند إنشاء الفهرس.
              الطالب يستطيع تحديثها إلى UID الخاص به
              عند ربط حسابه.
            */

            linkedUid: null,

            updatedAt:
              firebase.firestore.FieldValue.serverTimestamp()

          }, { merge: true });

          writtenNameKeys.add(item.key);
        }
      }

      await batch.commit();

      imported += chunk.length;

      message(
        "importMessage",
        `تم استيراد ${imported} من ${indexed.length} طالباً...`
      );
    }

    message(
      "importMessage",
      `اكتمل الاستيراد بنجاح. عدد الطلاب: ${imported}.`,
      true
    );

    parsedRows = [];

    $("excelFile").value = "";

    $("previewWrap").classList.add("hidden");

    await loadStudents();

  } catch (err) {

    console.error("Import error:", err);

    message(
      "importMessage",
      "فشل الاستيراد: " + friendlyError(err)
    );

  } finally {

    $("importButton").disabled = false;
  }
};


/* =========================================================
   الإعلانات
========================================================= */

function announcementDate(value) {

  if (!value) return null;

  const d = value.toDate
    ? value.toDate()
    : new Date(value);

  return Number.isNaN(d.getTime())
    ? null
    : d;
}

function announcementIsCurrent(a) {

  if (a.published !== true) return false;

  const now = Date.now();

  const start = announcementDate(a.startsAt);

  const end = announcementDate(a.endsAt);

  return (
    (!start || start.getTime() <= now) &&
    (!end || end.getTime() >= now)
  );
}


/* =========================================================
   بطاقة الإعلان
========================================================= */

function announcementCard(id, a, admin = false) {

  const typeLabels = {

    info: "معلومات",

    important: "مهم",

    urgent: "عاجل"

  };

  const type = typeLabels[a.type] || "إعلان";

  const date = announcementDate(a.createdAt);

  return `

    <article class="announcement-card ${esc(a.type || "info")}">

      <div class="announcement-top">

        <span class="announcement-type">
          ${type}
        </span>

        <small>
          ${date ? date.toLocaleString("ar") : "حديثاً"}
        </small>

      </div>

      <h3>${esc(a.title)}</h3>

      <p>${esc(a.body).replace(/\n/g, "<br>")}</p>

      ${admin ? `

        <div class="announcement-actions">

          <span class="muted">
            ${a.published ? "منشور" : "مسودة"}
          </span>

          <button
            class="outline"
            onclick="editAnnouncement('${id}')">
            تعديل
          </button>

          <button
            class="outline"
            onclick="toggleAnnouncement('${id}',${!a.published})">
            ${a.published ? "إيقاف النشر" : "نشر"}
          </button>

          <button
            class="danger-button"
            onclick="deleteAnnouncement('${id}')">
            حذف
          </button>

        </div>

      ` : ""}

    </article>

  `;
}


/* =========================================================
   إعلانات الطالب - تحديث مباشر
========================================================= */

function listenStudentAnnouncements() {

  if (announcementsUnsubscribe) {

    announcementsUnsubscribe();
  }

  announcementsUnsubscribe = db
    .collection("announcements")
    .where("published", "==", true)
    .limit(50)
    .onSnapshot(snap => {

      const items = snap.docs
        .map(d => ({
          id: d.id,
          ...d.data()
        }))
        .filter(announcementIsCurrent)
        .sort((a, b) => {

          return (
            (announcementDate(b.createdAt)?.getTime() || 0) -
            (announcementDate(a.createdAt)?.getTime() || 0)
          );

        });

      $("studentAnnouncements").innerHTML = items.length
        ? items.map(a =>
            announcementCard(a.id, a)
          ).join("")
        : '<p class="muted">لا توجد إعلانات جديدة حالياً.</p>';

    }, err => {

      console.error("Student announcements:", err);

      $("studentAnnouncements").innerHTML =
        '<p class="muted">تعذر تحميل الإعلانات. تحقق من قواعد Firestore.</p>';

    });
}


/* =========================================================
   إعلانات المدير
========================================================= */

async function loadAdminAnnouncements() {

  try {

    const snap = await db
      .collection("announcements")
      .orderBy("createdAt", "desc")
      .limit(100)
      .get();

    $("adminAnnouncementsList").innerHTML = snap.empty

      ? '<p class="muted">لا توجد إعلانات بعد.</p>'

      : snap.docs.map(d =>
          announcementCard(d.id, d.data(), true)
        ).join("");

  } catch (e) {

    console.error("Admin announcements:", e);

    $("adminAnnouncementsList").innerHTML =
      '<p class="message">تعذر تحميل الإعلانات: ' +
      esc(friendlyError(e)) +
      '</p>';
  }
}


/* =========================================================
   إعادة ضبط نموذج الإعلان
========================================================= */

function resetAnnouncementForm() {

  editingAnnouncementId = null;

  $("announcementForm").reset();

  $("announcementSave").textContent =
    "نشر الإعلان";

  $("announcementCancel").classList.add("hidden");
}


/* =========================================================
   تعديل إعلان
========================================================= */

window.editAnnouncement = async id => {

  try {

    const snap = await db
      .collection("announcements")
      .doc(id)
      .get();

    if (!snap.exists) return;

    const a = snap.data();

    editingAnnouncementId = id;

    $("announcementTitle").value =
      a.title || "";

    $("announcementBody").value =
      a.body || "";

    $("announcementType").value =
      a.type || "info";

    $("announcementPublished").checked =
      a.published === true;

    const start = announcementDate(a.startsAt);

    const end = announcementDate(a.endsAt);

    $("announcementStart").value = start
      ? new Date(
          start.getTime() -
          start.getTimezoneOffset() * 60000
        ).toISOString().slice(0, 16)
      : "";

    $("announcementEnd").value = end
      ? new Date(
          end.getTime() -
          end.getTimezoneOffset() * 60000
        ).toISOString().slice(0, 16)
      : "";

    $("announcementSave").textContent =
      "حفظ التعديلات";

    $("announcementCancel").classList.remove("hidden");

    $("announcementForm").scrollIntoView({
      behavior: "smooth",
      block: "center"
    });

  } catch (err) {

    alert(
      "تعذر فتح الإعلان: " + friendlyError(err)
    );
  }
};


/* =========================================================
   نشر / إيقاف إعلان
========================================================= */

window.toggleAnnouncement = async (id, published) => {

  try {

    const ref = db
      .collection("announcements")
      .doc(id);

    const before = await ref.get();

    if (!before.exists) {

      throw new Error("الإعلان غير موجود.");
    }

    const old = before.data() || {};

    await ref.update({

      published,

      updatedAt:
        firebase.firestore.FieldValue.serverTimestamp()

    });

    await loadAdminAnnouncements();

    if (published === true && old.published !== true) {

      try {

        await sendAnnouncementPush(
          id,
          old.title || "إعلان جديد من نتيجتي",
          old.body || "",
          old.type || "info"
        );

        alert(
          "تم نشر الإعلان وإرسال طلب الإشعار. تحقق من سجل Apps Script للتأكد من التنفيذ."
        );

      } catch (pushError) {

        alert(
          "تم نشر الإعلان، لكن تعذر إرسال طلب الإشعار: " +
          (pushError.message || pushError)
        );
      }
    }

  } catch (e) {

    alert(
      "تعذر تغيير حالة الإعلان: " +
      friendlyError(e)
    );
  }
};


/* =========================================================
   حذف إعلان
========================================================= */

window.deleteAnnouncement = async id => {

  if (!confirm("هل تريد حذف هذا الإعلان نهائياً؟")) {
    return;
  }

  try {

    await db
      .collection("announcements")
      .doc(id)
      .delete();

    await loadAdminAnnouncements();

  } catch (e) {

    alert(
      "تعذر حذف الإعلان: " +
      friendlyError(e)
    );
  }
};


/* =========================================================
   حفظ إعلان جديد أو تعديل إعلان
========================================================= */

$("announcementForm").addEventListener("submit", async e => {

  e.preventDefault();

  const title = $("announcementTitle").value.trim();

  const body = $("announcementBody").value.trim();

  if (!title || !body) {

    return message(
      "announcementMessage",
      "اكتب عنوان الإعلان ونصه."
    );
  }

  const start = $("announcementStart").value;

  const end = $("announcementEnd").value;

  if (
    start &&
    end &&
    new Date(end) <= new Date(start)
  ) {

    return message(
      "announcementMessage",
      "تاريخ النهاية يجب أن يكون بعد تاريخ البداية."
    );
  }

  if (!auth.currentUser) {

    return message(
      "announcementMessage",
      "يجب تسجيل الدخول بحساب المدير."
    );
  }

  try {

    const role = await getUserRole(auth.currentUser.uid);

    if (role !== "admin") {

      throw new Error(
        "هذه العملية متاحة للمدير فقط."
      );
    }

    const payload = {

      title,

      body,

      type: $("announcementType").value,

      published:
        $("announcementPublished").checked,

      startsAt: start
        ? firebase.firestore.Timestamp.fromDate(
            new Date(start)
          )
        : null,

      endsAt: end
        ? firebase.firestore.Timestamp.fromDate(
            new Date(end)
          )
        : null,

      updatedAt:
        firebase.firestore.FieldValue.serverTimestamp()

    };

    let savedId = editingAnnouncementId;

    let shouldNotify = false;

    if (editingAnnouncementId) {

      const ref = db
        .collection("announcements")
        .doc(editingAnnouncementId);

      const before = await ref.get();

      if (!before.exists) {

        throw new Error("الإعلان غير موجود.");
      }

      const wasPublished =
        before.data().published === true;

      await ref.update(payload);

      shouldNotify =
        payload.published === true &&
        !wasPublished;

    } else {

      const ref = db
        .collection("announcements")
        .doc();

      savedId = ref.id;

      await ref.set({

        ...payload,

        createdAt:
          firebase.firestore.FieldValue.serverTimestamp(),

        createdBy: auth.currentUser.uid

      });

      shouldNotify = payload.published === true;
    }

    message(
      "announcementMessage",
      "تم حفظ الإعلان بنجاح.",
      true
    );

    resetAnnouncementForm();

    await loadAdminAnnouncements();

    if (shouldNotify) {

      try {

        await sendAnnouncementPush(
          savedId,
          title,
          body,
          payload.type
        );

        message(
          "announcementMessage",
          "تم حفظ الإعلان وإرسال طلب الإشعار. تحقق من سجل Apps Script.",
          true
        );

      } catch (pushError) {

        message(
          "announcementMessage",
          "تم حفظ الإعلان، لكن تعذر إرسال طلب الإشعار: " +
          (pushError.message || pushError)
        );
      }
    }

  } catch (err) {

    message(
      "announcementMessage",
      "تعذر حفظ الإعلان: " +
      friendlyError(err)
    );
  }
});


/* =========================================================
   إلغاء تعديل الإعلان
========================================================= */

$("announcementCancel").onclick = resetAnnouncementForm;


/* =========================================================
   تحميل سجلات الطلاب للمدير
========================================================= */

async function loadStudents() {

  const body = $("studentsTable");

  body.innerHTML =
    "<tr><td colspan='6'>جارٍ التحميل...</td></tr>";

  try {

    const snap = await db
      .collection("studentRecords")
      .orderBy("studentNumber")
      .limit(500)
      .get();

    body.innerHTML = snap.empty

      ? "<tr><td colspan='6'>لا توجد بيانات.</td></tr>"

      : snap.docs.map(d => {

          const s = d.data();

          return `

            <tr>

              <td>${esc(s.studentNumber)}</td>

              <td>${esc(s.name)}</td>

              <td>${esc(s.department)}</td>

              <td>${esc(s.semester)}</td>

              <td>${esc(s.total ?? "—")}</td>

              <td>${esc(s.status || s.decision || "نشط")}</td>

            </tr>

          `;

        }).join("");

  } catch (e) {

    console.error("Load students:", e);

    body.innerHTML =
      "<tr><td colspan='6'>تعذر تحميل البيانات. تحقق من صلاحيات Firestore.</td></tr>";
  }
}


/* =========================================================
   نهاية app.js
========================================================= */

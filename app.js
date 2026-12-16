const $ = id => document.getElementById(id);
let parsedRows = [];
let currentStudentId = null;
let loginMode = "student";
const googleProvider = new firebase.auth.GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

function show(view) {
  ["authView","studentView","adminView"].forEach(id => $(id).classList.toggle("hidden", id !== view));
}
function message(id, text, good=false) {
  $(id).textContent = text;
  $(id).className = "message " + (good ? "success" : "");
}
function cleanId(v) { return String(v ?? "").trim().replace(/\.0$/, ""); }
function esc(v) { return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

function setLoginMode(mode) {
  loginMode = mode;
  const isAdmin = mode === "admin";
  $("adminLoginFields").classList.toggle("hidden", !isAdmin);
  $("googleLoginButton").classList.toggle("hidden", isAdmin);
  $("identityLabel").textContent = "البريد الإلكتروني للمدير";
  $("loginHint").textContent = isAdmin
    ? "دخول المسؤول باستخدام البريد الإلكتروني وكلمة المرور"
    : "سجّل الدخول بحساب Google، وسيتم مطابقة اسمك الكامل مع سجل الطلاب المستورد من Excel.";
  $("studentMode").classList.toggle("active", !isAdmin);
  $("adminMode").classList.toggle("active", isAdmin);
  $("studentMode").setAttribute("aria-pressed", String(!isAdmin));
  $("adminMode").setAttribute("aria-pressed", String(isAdmin));
  message("authMessage", "");
}
$("studentMode").addEventListener("click", () => setLoginMode("student"));
$("adminMode").addEventListener("click", () => setLoginMode("admin"));

$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (loginMode !== "admin") return;
  const email = String($("adminEmail").value || "").trim();
  const password = $("adminPassword").value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return message("authMessage", "أدخل بريداً إلكترونياً صحيحاً للمدير.");
  message("authMessage", "جارٍ التحقق من حساب الإدارة...");
  try {
    await auth.signInWithEmailAndPassword(email, password);
    const role = await getUserRole(auth.currentUser.uid);
    if (role !== "admin") {
      await auth.signOut();
      return message("authMessage", "هذا الحساب غير مسجل كمدير. أضف مستند roles لهذا UID من Firestore.");
    }
    await routeUser(auth.currentUser);
  } catch (err) {
    message("authMessage", err.code === "auth/invalid-credential" ? "بيانات دخول الإدارة غير صحيحة." : (err.message || "تعذر تسجيل الدخول."));
  }
});

$("googleLoginButton").addEventListener("click", async () => {
  message("authMessage", "جارٍ فتح تسجيل الدخول بواسطة Google...");
  try {
    await auth.signInWithPopup(googleProvider);
  } catch (err) {
    const msg = err.code === "auth/popup-closed-by-user" ? "تم إغلاق نافذة تسجيل الدخول." :
      err.code === "auth/unauthorized-domain" ? "يجب إضافة نطاق الموقع إلى Authorized domains في Firebase Authentication." :
      (err.message || "تعذر تسجيل الدخول بواسطة Google.");
    message("authMessage", msg);
  }
});

async function getUserRole(uid) {
  const roleDoc = await db.collection("roles").doc(uid).get();
  return roleDoc.exists ? String(roleDoc.data().role || "").toLowerCase() : "student";
}

async function routeUser(user) {
  const role = await getUserRole(user.uid);
  if (role === "admin") {
    show("adminView");
    await loadStudents();
    return;
  }
  let doc = await db.collection("students").doc(user.uid).get();
  if (!doc.exists || doc.data().active !== true) {
    try {
      const claim = functions.httpsCallable("claimStudentAccount");
      await claim({});
      doc = await db.collection("students").doc(user.uid).get();
    } catch (err) {
      await auth.signOut();
      show("authView");
      const code = err.code || "";
      const detail = err.message || "تعذر ربط الحساب بسجل الطالب.";
      message("authMessage", code.includes("not-found") ? detail : detail.replace(/^functions\//, ""));
      return;
    }
  }
  if (!doc.exists || doc.data().active !== true) {
    await auth.signOut(); show("authView");
    message("authMessage", "هذا الحساب غير مرتبط بسجل طالب معتمد.");
    return;
  }
  currentStudentId = doc.data().studentNumber;
  $("studentName").textContent = "مرحباً، " + doc.data().name;
  $("studentMeta").textContent = `الرقم الجامعي: ${doc.data().studentNumber} · ${doc.data().department || ""}`;
  await loadOwnResult(doc.data());
  show("studentView");
}

async function loadOwnResult(student) {
  const snap = await db.collection("results").doc(student.studentNumber).get();
  const host = $("studentResult");
  if (!snap.exists) { host.innerHTML = "<h2>لا توجد نتيجة منشورة حالياً</h2>"; return; }
  const r = snap.data();

  // حالة الحجب لها الأولوية على عرض أي درجات أو مواد.
  if (String(r.status || "").trim() === "محجوب" || r.blocked === true) {
    host.innerHTML = `<div class="blocked-box"><div class="blocked-icon">🔒</div><h2>قم بمراجعة الإدارة</h2><p class="muted">نتيجتك محجوبة حالياً. يرجى مراجعة إدارة الكلية.</p></div>`;
    return;
  }

  const courses = Array.isArray(r.courses) ? r.courses : [];
  const isCourseFailed = c => c.failed === true || (c.grade !== null && c.grade !== undefined && c.grade !== "" && Number(c.grade) < 50) || /^(f|f\+|راسب|رسوب|محروم)$/i.test(String(c.gradeLabel || c.grade || "").trim());
  const failed = courses.filter(isCourseFailed);
  const decision = failed.length ? "ملحق" : (r.decision || "ناجح");
  const failedNames = failed.map(c => c.name).filter(Boolean);
  const failedText = failedNames.length ? ` (${failedNames.map(esc).join("، ")})` : "";
  const courseRows = courses.length ? `<div class="table-wrap"><table><thead><tr><th>المقرر</th><th>التقدير / الدرجة</th><th>الحالة</th></tr></thead><tbody>${courses.map(c => {
    const isFailed = isCourseFailed(c);
    return `<tr><td>${esc(c.name)}</td><td>${esc(c.gradeLabel || c.grade || "—")}</td><td class="${isFailed ? "danger" : "success"}">${isFailed ? "راسب" : "مجتاز"}</td></tr>`;
  }).join("")}</tbody></table></div>` : `<p class="muted">لا توجد تفاصيل مقررات مسجلة لهذه النتيجة.</p>`;
  host.innerHTML = `<h2>النتيجة الدراسية</h2><div class="result-grid">
    <div class="metric"><small>السنة الدراسية</small><b>${esc(r.academicYear)}</b></div>
    <div class="metric"><small>الفصل الدراسي</small><b>${esc(r.semester)}</b></div>
    <div class="metric"><small>المجموع</small><b>${esc(r.total)}</b></div>
    <div class="metric"><small>المعدل</small><b>${esc(r.gpa || "—")}</b></div>
    <div class="metric"><small>النتيجة</small><b class="${failed.length ? "danger" : "success"}">${esc(decision)}${failedText}</b></div>
  </div>${courseRows}<p class="muted">آخر تحديث: ${r.updatedAt?.toDate ? r.updatedAt.toDate().toLocaleString("ar") : "—"}</p>`;
}

$("logoutStudent").onclick = () => auth.signOut();
$("logoutAdmin").onclick = () => auth.signOut();
auth.onAuthStateChanged(async user => {
  if (!user) { show("authView"); return; }
  try { await routeUser(user); } catch (e) { console.error(e); await auth.signOut(); show("authView"); }
});

// يدعم أسماء الأعمدة العربية المطلوبة، كما يدعم الأسماء الإنجليزية القديمة.
const HEADER_ALIASES = {
  studentId: ["رقم الطالب", "الرقم الجامعي", "studentId", "studentNumber"],
  name: ["اسم الطالب", "name"],
  department: ["التخصص", "القسم", "department"],
  decision: ["القرار", "decision"],
  password: ["كلمة المرور", "password"], // عمود قديم يُتجاهل ولا يُستخدم
  academicYear: ["السنة الدراسية", "academicYear"],
  semester: ["الفصل الدراسي", "الفصل", "semester"],
  total: ["المجموع", "total"],
  gpa: ["المعدل", "gpa"],
  status: ["الحالة", "status"]
};
const normalizeHeader = v => String(v ?? "").trim().toLowerCase();
function findColumn(headers, key) {
  const aliases = HEADER_ALIASES[key].map(normalizeHeader);
  return headers.find(h => aliases.includes(normalizeHeader(h)));
}
function parseCourseGrade(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && raw !== "") {
    if (numeric < 0 || numeric > 100) throw new Error(`الدرجة ${raw} خارج النطاق 0 إلى 100.`);
    return { grade: numeric, gradeLabel: raw, failed: numeric < 50 };
  }
  const g = raw.toUpperCase().replace(/\s+/g, "");
  const failed = ["F", "F+", "راسب", "رسوب", "محروم"].includes(g);
  return { grade: failed ? 0 : null, gradeLabel: raw, failed };
}
$("excelFile").addEventListener("change", async e => {
  parsedRows = [];
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = await file.arrayBuffer();
    const wb = XLSX.read(data, {type:"array"});
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const matrix = XLSX.utils.sheet_to_json(sheet, {header:1, defval:"", raw:false});
    if (matrix.length < 2) throw new Error("الملف لا يحتوي على صفوف بيانات.");
    const headers = matrix[0].map(h => String(h ?? "").trim());
    const columns = {};
    Object.keys(HEADER_ALIASES).forEach(k => columns[k] = findColumn(headers, k));
    const required = ["studentId", "name", "department", "decision"];
    const missing = required.filter(k => !columns[k]);
    if (missing.length) throw new Error("الأعمدة الأساسية الناقصة: " + missing.map(k => HEADER_ALIASES[k][0]).join("، "));
    const reserved = new Set(Object.values(columns).filter(Boolean).map(normalizeHeader));
    // كل عمود غير معروف آخر يمثل مقرراً؛ لذلك العدد والأسماء غير محدودة عملياً.
    const courseColumns = headers.filter(h => h && !reserved.has(normalizeHeader(h)));
    if (!courseColumns.length) throw new Error("لم يتم العثور على أعمدة مقررات. أضف أسماء المواد بعد عمود التخصص وقبل القرار.");
    const cell = (row, key) => columns[key] ? row[headers.indexOf(columns[key])] : "";
    parsedRows = matrix.slice(1).filter(row => row.some(v => String(v ?? "").trim() !== "")).map(row => {
      const courses = courseColumns.map(courseName => {
        const value = row[headers.indexOf(courseName)];
        const parsed = parseCourseGrade(value);
        return parsed ? {name:courseName, ...parsed} : null;
      }).filter(Boolean);
      return {
        studentId: cleanId(cell(row,"studentId")), name:String(cell(row,"name")).trim(),
        department:String(cell(row,"department")).trim(), decision:String(cell(row,"decision")).trim(),
        academicYear:String(cell(row,"academicYear")).trim(), semester:String(cell(row,"semester")).trim(),
        total: cell(row,"total") === "" ? null : Number(cell(row,"total")),
        gpa:String(cell(row,"gpa")).trim(), status:String(cell(row,"status") || "نشط").trim(), courses
      };
    });
    if (!parsedRows.length) throw new Error("الملف لا يحتوي على سجلات طلاب.");
    if (parsedRows.some(r => !r.studentId || !r.name || !r.department || !r.decision || !r.courses.length))
      throw new Error("تأكد من وجود رقم الطالب والاسم والتخصص والقرار ودرجة واحدة على الأقل لكل طالب.");
    if (parsedRows.some(r => r.total !== null && !Number.isFinite(r.total))) throw new Error("يوجد مجموع غير رقمي.");
    const ids = parsedRows.map(r=>r.studentId);
    if (new Set(ids).size !== ids.length) throw new Error("يوجد رقم طالب مكرر داخل الملف.");
    renderPreview(parsedRows);
    const count = courseColumns.length;
    message("importMessage",`تمت قراءة ${parsedRows.length} طالباً و${count} مقرراً. راجع المعاينة ثم اضغط استيراد.`,true);
  } catch (err) { parsedRows=[]; message("importMessage",err.message || "تعذر قراءة الملف."); }
});
function renderPreview(rows) {
  $("previewWrap").classList.remove("hidden");
  const courseNames = [...new Set(rows.flatMap(r => r.courses.map(c => c.name)))];
  const cols = ["studentId","name","department",...courseNames,"decision"];
  const labels = {studentId:"رقم الطالب",name:"اسم الطالب",department:"التخصص",decision:"القرار"};
  $("previewTable").innerHTML = `<thead><tr>${cols.map(c=>`<th>${esc(labels[c] || c)}</th>`).join("")}</tr></thead><tbody>${rows.slice(0,10).map(r=>`<tr>${cols.map(c=>`<td>${esc(labels[c] ? r[c] : (r.courses.find(x=>x.name===c)?.gradeLabel || "—"))}</td>`).join("")}</tr>`).join("")}</tbody>`;
}
$("importButton").onclick = async () => {
  if (!parsedRows.length) return message("importMessage","اختر ملف Excel صالحاً أولاً.");
  if (!confirm(`سيتم استيراد/تحديث ${parsedRows.length} طالباً. هل تريد المتابعة؟`)) return;
  $("importButton").disabled = true;
  message("importMessage","جارٍ الاستيراد...");
  try {
    const importFn = functions.httpsCallable("importStudents");
    let imported = 0;
    // تقسيم البيانات لتجنب حدود حجم طلب Cloud Functions.
    for (let i=0; i<parsedRows.length; i+=50) {
      const part = parsedRows.slice(i,i+50);
      const result = await importFn({rows:part});
      imported += result.data.processed;
    }
    message("importMessage",`اكتمل الاستيراد. عدد السجلات المعالجة: ${imported}`,true);
    parsedRows=[]; $("excelFile").value=""; $("previewWrap").classList.add("hidden");
    await loadStudents();
  } catch (err) { message("importMessage","فشل الاستيراد: "+(err.message || err)); }
  finally { $("importButton").disabled = false; }
};
async function loadStudents() {
  const body = $("studentsTable");
  body.innerHTML = "<tr><td colspan='6'>جارٍ التحميل...</td></tr>";
  try {
    const snap = await db.collection("studentRecords").orderBy("studentNumber").limit(500).get();
    body.innerHTML = snap.empty ? "<tr><td colspan='6'>لا توجد بيانات.</td></tr>" : snap.docs.map(d=>{
      const s=d.data();
      return `<tr><td>${esc(s.studentNumber)}</td><td>${esc(s.name)}</td><td>${esc(s.department)}</td><td>${esc(s.semester)}</td><td>${esc(s.total ?? "—")}</td><td>${esc(s.status || s.decision || "نشط")}</td></tr>`;
    }).join("");
  } catch(e) { body.innerHTML="<tr><td colspan='6'>تعذر تحميل البيانات.</td></tr>"; }
}

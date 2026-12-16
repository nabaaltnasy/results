
import {
    auth,
    db,
    googleProvider
} from "./firebase-config.js";

import {
    onAuthStateChanged,
    signInWithPopup,
    signInWithEmailAndPassword,
    signOut
} from "https://www.gstatic.com/firebasejs/12.5.0/firebase-auth.js";

import {
    collection,
    doc,
    getDoc,
    getDocs,
    setDoc,
    addDoc,
    updateDoc,
    deleteDoc,
    query,
    where,
    orderBy,
    serverTimestamp,
    writeBatch
} from "https://www.gstatic.com/firebasejs/12.5.0/firebase-firestore.js";

const $ = id => document.getElementById(id);

let currentUser = null;
let currentRole = null;
let currentStudent = null;
let parsedRows = [];

function showMessage(id, message, type = "info") {
    const element = $(id);
    if (!element) return;

    element.textContent = message;
    element.className = `message ${type}`;
}

function clearMessage(id) {
    const element = $(id);
    if (element) {
        element.textContent = "";
        element.className = "message";
    }
}

function showView(view) {
    ["authView", "studentView", "adminView"].forEach(id => {
        $(id)?.classList.add("hidden");
    });

    $(view)?.classList.remove("hidden");
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function formatDate(value) {
    if (!value) return "غير محدد";

    const date = value.toDate
        ? value.toDate()
        : new Date(value);

    if (Number.isNaN(date.getTime())) return "غير محدد";

    return date.toLocaleDateString("ar", {
        year: "numeric",
        month: "long",
        day: "numeric"
    });
}

function normalizeStudentNumber(value) {
    return String(value ?? "").trim().replace(/\.0$/, "");
}

// =========================
// تسجيل الدخول
// =========================

async function studentLogin() {
    clearMessage("authMessage");

    try {
        await signInWithPopup(auth, googleProvider);
    } catch (error) {
        showMessage(
            "authMessage",
            "تعذر تسجيل الدخول بحساب Google: " + error.message,
            "error"
        );
    }
}

$("googleLoginBtn")?.addEventListener("click", studentLogin);

$("adminLoginForm")?.addEventListener("submit", async event => {
    event.preventDefault();

    clearMessage("authMessage");

    const email = $("adminEmail")?.value.trim();
    const password = $("adminPassword")?.value;

    if (!email || !password) {
        showMessage("authMessage", "أدخل البريد الإلكتروني وكلمة المرور.", "error");
        return;
    }

    try {
        await signInWithEmailAndPassword(auth, email, password);
    } catch (error) {
        showMessage(
            "authMessage",
            "تعذر تسجيل الدخول: " + error.message,
            "error"
        );
    }
});

$("logoutBtn")?.addEventListener("click", async () => {
    try {
        await signOut(auth);
    } catch (error) {
        showMessage("globalMessage", error.message, "error");
    }
});

// =========================
// التحقق من صلاحية الحساب
// =========================

onAuthStateChanged(auth, async user => {
    currentUser = user;
    currentRole = null;
    currentStudent = null;

    if (!user) {
        showView("authView");
        return;
    }

    try {
        const roleSnapshot = await getDoc(
            doc(db, "roles", user.uid)
        );

        if (roleSnapshot.exists() &&
            roleSnapshot.data().role === "admin") {

            currentRole = "admin";
            showView("adminView");

            await loadAdminDashboard();
            await loadAdminAnnouncements();

            return;
        }

        const studentSnapshot = await getDoc(
            doc(db, "students", user.uid)
        );

        if (!studentSnapshot.exists()) {
            await signOut(auth);

            showMessage(
                "authMessage",
                "حسابك غير مربوط برقم جامعي. يرجى مراجعة إدارة الجامعة.",
                "error"
            );

            showView("authView");
            return;
        }

        currentRole = "student";
        currentStudent = studentSnapshot.data();

        showView("studentView");

        await loadStudentDashboard();

    } catch (error) {
        console.error(error);

        showView("authView");

        showMessage(
            "authMessage",
            "تعذر التحقق من صلاحية الحساب. راجع إعدادات Firebase.",
            "error"
        );
    }
});

// =========================
// لوحة الطالب
// =========================

async function loadStudentDashboard() {
    if (!currentUser || !currentStudent) return;

    const studentName =
        currentStudent.studentName ||
        currentUser.displayName ||
        "طالب";

    const studentNumber = normalizeStudentNumber(
        currentStudent.studentNumber
    );

    $("studentWelcome").textContent = `مرحباً، ${studentName}`;

    $("studentAvatar").textContent =
        studentName.charAt(0) || "ط";

    $("studentNumberValue").textContent = studentNumber;

    $("studentDepartment").textContent =
        currentStudent.department || "غير محدد";

    const resultSnapshot = await getDoc(
        doc(db, "results", studentNumber)
    );

    if (resultSnapshot.exists()) {
        const result = resultSnapshot.data();

        $("studentUpdated").textContent =
            formatDate(result.updatedAt);

        renderStudentResults(result.courses || []);
    } else {
        $("studentUpdated").textContent = "لا توجد نتائج";
        renderStudentResults([]);
    }

    await loadStudentAnnouncements();
}

function renderStudentResults(courses) {
    const container = $("studentResults");
    if (!container) return;

    if (!courses.length) {
        container.innerHTML = `
            <div class="empty-state">
                لا توجد نتائج متاحة حالياً.
            </div>
        `;
        return;
    }

    container.innerHTML = `
        <div class="table-wrapper">
            <table>
                <thead>
                    <tr>
                        <th>رمز المادة</th>
                        <th>اسم المادة</th>
                        <th>الدرجة</th>
                        <th>التقدير</th>
                        <th>الحالة</th>
                    </tr>
                </thead>
                <tbody>
                    ${courses.map(course => `
                        <tr>
                            <td>${escapeHTML(course.courseCode)}</td>
                            <td>${escapeHTML(course.courseName)}</td>
                            <td>${escapeHTML(course.score)}</td>
                            <td>${escapeHTML(course.grade)}</td>
                            <td>${escapeHTML(course.status)}</td>
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        </div>
    `;
}

// =========================
// إعلانات الطلاب
// =========================

async function loadStudentAnnouncements() {
    const container = $("studentAnnouncements");
    if (!container) return;

    const announcementsQuery = query(
        collection(db, "announcements"),
        where("published", "==", true),
        orderBy("createdAt", "desc")
    );

    const snapshot = await getDocs(announcementsQuery);

    if (snapshot.empty) {
        container.innerHTML = `
            <div class="empty-state">لا توجد إعلانات حالياً.</div>
        `;
        return;
    }

    container.innerHTML = snapshot.docs.map(item => {
        const data = item.data();

        return `
            <article class="announcement">
                <h4>${escapeHTML(data.title)}</h4>
                <p>${escapeHTML(data.body)}</p>
                <div class="announcement-meta">
                    ${formatDate(data.createdAt)}
                </div>
            </article>
        `;
    }).join("");
}

$("refreshStudentBtn")?.addEventListener("click", async () => {
    try {
        await loadStudentDashboard();
        showMessage("globalMessage", "تم تحديث البيانات.", "success");
    } catch (error) {
        showMessage("globalMessage", error.message, "error");
    }
});

// =========================
// لوحة المدير
// =========================

async function requireAdmin() {
    if (!currentUser || currentRole !== "admin") {
        throw new Error("هذه العملية متاحة للمدير فقط.");
    }
}

async function loadAdminDashboard() {
    await requireAdmin();

    const [students, results, announcements] = await Promise.all([
        getDocs(collection(db, "students")),
        getDocs(collection(db, "results")),
        getDocs(collection(db, "announcements"))
    ]);

    $("adminStudentsCount").textContent = students.size;
    $("adminResultsCount").textContent = results.size;
    $("adminAnnouncementsCount").textContent = announcements.size;
}

$("refreshAdminBtn")?.addEventListener("click", async () => {
    try {
        await loadAdminDashboard();
        await loadAdminAnnouncements();

        showMessage("globalMessage", "تم تحديث لوحة الإدارة.", "success");
    } catch (error) {
        showMessage("globalMessage", error.message, "error");
    }
});

// =========================
// استيراد Excel
// =========================

$("previewExcelBtn")?.addEventListener("click", async () => {
    await previewExcel();
});

$("downloadTemplateBtn")?.addEventListener("click", downloadTemplate);

async function previewExcel() {
    await requireAdmin();

    const file = $("excelFile")?.files?.[0];

    if (!file) {
        showMessage("importMessage", "اختر ملف Excel أولاً.", "error");
        return;
    }

    try {
        const buffer = await file.arrayBuffer();

        const workbook = XLSX.read(buffer, {
            type: "array"
        });

        const sheet = workbook.Sheets[workbook.SheetNames[0]];

        parsedRows = XLSX.utils.sheet_to_json(sheet, {
            defval: ""
        });

        if (!parsedRows.length) {
            throw new Error("الملف لا يحتوي على بيانات.");
        }

        const required = [
            "studentNumber",
            "studentName",
            "department",
            "courseName",
            "score"
        ];

        const missing = required.filter(key =>
            !Object.keys(parsedRows[0]).includes(key)
        );

        if (missing.length) {
            throw new Error(
                "أعمدة مفقودة: " + missing.join(", ")
            );
        }

        renderExcelPreview(parsedRows);

        $("importExcelBtn").disabled = false;

        showMessage(
            "importMessage",
            `تمت قراءة ${parsedRows.length} صف بنجاح.`,
            "success"
        );

    } catch (error) {
        parsedRows = [];
        $("importExcelBtn").disabled = true;

        showMessage(
            "importMessage",
            "تعذر قراءة الملف: " + error.message,
            "error"
        );
    }
}

function renderExcelPreview(rows) {
    const container = $("excelPreview");
    if (!container) return;

    const sample = rows.slice(0, 10);

    const headers = Object.keys(sample[0]);

    container.innerHTML = `
        <div class="table-wrapper preview-table">
            <table>
                <thead>
                    <tr>
                        ${headers.map(h => `<th>${escapeHTML(h)}</th>`).join("")}
                    </tr>
                </thead>
                <tbody>
                    ${sample.map(row => `
                        <tr>
                            ${headers.map(h => `
                                <td>${escapeHTML(row[h])}</td>
                            `).join("")}
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        </div>
        <p class="card-description">
            عرض أول ${sample.length} صفوف من أصل ${rows.length}.
        </p>
    `;
}

function downloadTemplate() {
    const rows = [{
        studentNumber: "20260001",
        studentName: "اسم الطالب",
        department: "علوم الحاسوب",
        academicYear: "2026",
        semester: "الأول",
        courseCode: "CS101",
        courseName: "مقدمة في الحاسوب",
        score: 85,
        grade: "جيد جداً",
        status: "ناجح"
    }];

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(
        workbook,
        worksheet,
        "Results"
    );

    XLSX.writeFile(workbook, "Natijati_PRO_Template.xlsx");
}

$("importExcelBtn")?.addEventListener("click", importExcel);

async function importExcel() {
    await requireAdmin();

    if (!parsedRows.length) {
        showMessage("importMessage", "اعرض معاينة الملف أولاً.", "error");
        return;
    }

    const grouped = new Map();

    try {
        for (const row of parsedRows) {
            const number = normalizeStudentNumber(row.studentNumber);

            if (!number || !row.studentName || !row.courseName) {
                throw new Error("يوجد صف ينقصه رقم الطالب أو اسمه أو اسم المادة.");
            }

            const score = Number(row.score);

            if (!Number.isFinite(score)) {
                throw new Error(`درجة غير صحيحة للطالب ${number}`);
            }

            if (!grouped.has(number)) {
                grouped.set(number, {
                    studentNumber: number,
                    studentName: String(row.studentName).trim(),
                    department: String(row.department || "").trim(),
                    academicYear: String(row.academicYear || ""),
                    semester: String(row.semester || ""),
                    courses: []
                });
            }

            grouped.get(number).courses.push({
                courseCode: String(row.courseCode || ""),
                courseName: String(row.courseName || ""),
                academicYear: String(row.academicYear || ""),
                semester: String(row.semester || ""),
                score,
                grade: String(row.grade || ""),
                status: String(row.status || "")
            });
        }

        const entries = [...grouped.values()];

        // عمليتان لكل طالب، لذا نستخدم 200 طالب كحد أقصى لكل دفعة.
        for (let start = 0; start < entries.length; start += 200) {
            const chunk = entries.slice(start, start + 200);
            const batch = writeBatch(db);

            for (const student of chunk) {
                const number = student.studentNumber;

                batch.set(
                    doc(db, "results", number),
                    {
                        ...student,
                        updatedAt: serverTimestamp(),
                        updatedBy: currentUser.uid
                    },
                    { merge: true }
                );

                batch.set(
                    doc(db, "studentRecords", number),
                    {
                        studentNumber: number,
                        studentName: student.studentName,
                        department: student.department,
                        academicYear: student.academicYear,
                        updatedAt: serverTimestamp()
                    },
                    { merge: true }
                );
            }

            await batch.commit();
        }

        showMessage(
            "importMessage",
            `تم استيراد نتائج ${entries.length} طالباً بنجاح.`,
            "success"
        );

        $("importExcelBtn").disabled = true;

        await loadAdminDashboard();

    } catch (error) {
        console.error(error);

        showMessage(
            "importMessage",
            "فشل الاستيراد: " + error.message,
            "error"
        );
    }
}

// =========================
// إدارة الإعلانات
// =========================

$("announcementForm")?.addEventListener("submit", async event => {
    event.preventDefault();

    await requireAdmin();

    const title = $("announcementTitle")?.value.trim();
    const body = $("announcementBody")?.value.trim();
    const published = $("announcementPublish")?.checked ?? false;

    if (!title || !body) {
        showMessage("announcementMessage", "أدخل عنوان الإعلان ومحتواه.", "error");
        return;
    }

    try {
        await addDoc(collection(db, "announcements"), {
            title,
            body,
            published,
            createdBy: currentUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });

        $("announcementForm").reset();

        showMessage(
            "announcementMessage",
            "تم حفظ الإعلان بنجاح.",
            "success"
        );

        await loadAdminAnnouncements();
        await loadAdminDashboard();

    } catch (error) {
        showMessage(
            "announcementMessage",
            "تعذر حفظ الإعلان: " + error.message,
            "error"
        );
    }
});

async function loadAdminAnnouncements() {
    await requireAdmin();

    const container = $("adminAnnouncementsList");
    if (!container) return;

    const q = query(
        collection(db, "announcements"),
        orderBy("createdAt", "desc")
    );

    const snapshot = await getDocs(q);

    if (snapshot.empty) {
        container.innerHTML = `
            <div class="empty-state">لا توجد إعلانات.</div>
        `;
        return;
    }

    container.innerHTML = snapshot.docs.map(item => {
        const data = item.data();

        return `
            <article class="announcement">
                <h4>${escapeHTML(data.title)}</h4>
                <p>${escapeHTML(data.body)}</p>

                <div class="announcement-meta">
                    الحالة:
                    ${data.published ? "منشور" : "مسودة"}
                    — ${formatDate(data.createdAt)}
                </div>

                <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
                    <button class="btn btn-light"
                        data-action="toggle"
                        data-id="${escapeHTML(item.id)}"
                        data-published="${data.published}">
                        ${data.published ? "إلغاء النشر" : "نشر"}
                    </button>

                    <button class="btn btn-danger"
                        data-action="delete"
                        data-id="${escapeHTML(item.id)}">
                        حذف
                    </button>
                </div>
            </article>
        `;
    }).join("");
}

$("adminAnnouncementsList")?.addEventListener("click", async event => {
    const button = event.target.closest("button[data-action]");

    if (!button) return;

    await requireAdmin();

    const id = button.dataset.id;
    const action = button.dataset.action;

    try {
        const reference = doc(db, "announcements", id);

        if (action === "toggle") {
            const published = button.dataset.published === "true";

            await updateDoc(reference, {
                published: !published,
                updatedAt: serverTimestamp()
            });
        }

        if (action === "delete") {
            if (!confirm("هل تريد حذف هذا الإعلان؟")) return;

            await deleteDoc(reference);
        }

        await loadAdminAnnouncements();
        await loadAdminDashboard();

    } catch (error) {
        showMessage("globalMessage", error.message, "error");
    }
});

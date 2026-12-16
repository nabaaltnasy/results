
const admin = require("firebase-admin");

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
const SERVICE_ACCOUNT_JSON = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

if (!PROJECT_ID || !SERVICE_ACCOUNT_JSON) {
  console.error("Missing Firebase GitHub Secrets.");
  process.exit(1);
}

let serviceAccount;

try {
  serviceAccount = JSON.parse(SERVICE_ACCOUNT_JSON);
} catch (error) {
  console.error("Invalid service account JSON.");
  process.exit(1);
}

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  projectId: PROJECT_ID
});

const db = admin.firestore();
const messaging = admin.messaging();

const COLLECTION = "announcements";
const TOPIC = "students";

async function sendAnnouncement(doc) {
  const data = doc.data();

  if (data.pushStatus !== "pending") return;

  if (data.published !== true) {
    console.log(`Announcement ${doc.id} is not published.`);
    return;
  }

  const now = Date.now();

  if (data.startsAt && data.startsAt.toMillis() > now) {
    console.log(`Announcement ${doc.id} is scheduled for later.`);
    return;
  }

  if (data.endsAt && data.endsAt.toMillis() < now) {
    await doc.ref.update({
      pushStatus: "expired",
      pushLastError: "Announcement expired before sending."
    });
    return;
  }

  const title = String(data.title || "إعلان جديد").slice(0, 120);
  const body = String(data.body || data.message || "").slice(0, 1000);

  if (!body.trim()) {
    await doc.ref.update({
      pushStatus: "failed",
      pushLastError: "Announcement body is empty."
    });
    return;
  }

  try {
    const messageId = await messaging.send({
      topic: TOPIC,
      notification: {
        title,
        body
      },
      data: {
        announcementId: doc.id,
        type: String(data.type || "info")
      },
      android: {
        priority: "high",
        notification: {
          channelId: "natijati_announcements",
          sound: "default"
        }
      }
    });

    await doc.ref.update({
      pushStatus: "sent",
      pushSentAt: admin.firestore.FieldValue.serverTimestamp(),
      pushMessageName: messageId,
      pushLastError: admin.firestore.FieldValue.delete()
    });

    console.log(`Sent announcement ${doc.id}: ${messageId}`);

  } catch (error) {
    console.error(`Failed announcement ${doc.id}:`, error.message);

    await doc.ref.update({
      pushStatus: "pending",
      pushLastError: String(error.message || error).slice(0, 1000),
      pushLastAttemptAt: admin.firestore.FieldValue.serverTimestamp()
    });

    throw error;
  }
}

async function main() {
  console.log("Natijati PRO notification sender started.");

  const snapshot = await db
    .collection(COLLECTION)
    .where("pushStatus", "==", "pending")
    .limit(100)
    .get();

  if (snapshot.empty) {
    console.log("No pending announcements.");
    return;
  }

  console.log(`Found ${snapshot.size} pending announcements.`);

  for (const doc of snapshot.docs) {
    try {
      await sendAnnouncement(doc);
    } catch (error) {
      console.error(`Error processing ${doc.id}:`, error.message);
    }
  }

  console.log("Notification sender finished.");
}

main()
  .then(() => process.exit(0))
  .catch(error => {
    console.error("Fatal error:", error);
    process.exit(1);
  });

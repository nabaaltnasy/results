
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.5.0/firebase-app.js";

import {
    getAuth,
    GoogleAuthProvider
} from "https://www.gstatic.com/firebasejs/12.5.0/firebase-auth.js";

import {
    getFirestore
} from "https://www.gstatic.com/firebasejs/12.5.0/firebase-firestore.js";

import {
    getMessaging,
    isSupported
} from "https://www.gstatic.com/firebasejs/12.5.0/firebase-messaging.js";

export const firebaseConfig = {
   apiKey: "AIzaSyA1dvN7SAv0Tmt-DA1xVharSuECXxJGh8M",
    authDomain: "results-28807.firebaseapp.com",
    projectId: "results-28807",
    storageBucket: "results-28807.firebasestorage.app",
    messagingSenderId: "506878666101",
    appId: "1:506878666101:web:2ba184a4db61e5f3561f3c",
    measurementId: "G-CQ72KCG5TE"
};

export const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);

export const db = getFirestore(app);

export const googleProvider = new GoogleAuthProvider();

googleProvider.setCustomParameters({
    prompt: "select_account"
});

export async function getFirebaseMessaging() {
    try {
        if (await isSupported()) {
            return getMessaging(app);
        }
    } catch (error) {
        console.warn("Firebase Messaging غير مدعوم:", error);
    }

    return null;
}
 

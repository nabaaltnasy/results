// ضع إعدادات مشروع Firebase الخاص بك هنا من Project settings > Your apps.
  const firebaseConfig = {
    apiKey: "AIzaSyA1dvN7SAv0Tmt-DA1xVharSuECXxJGh8M",
    authDomain: "results-28807.firebaseapp.com",
    projectId: "results-28807",
    storageBucket: "results-28807.firebasestorage.app",
    messagingSenderId: "506878666101",
    appId: "1:506878666101:web:2ba184a4db61e5f3561f3c",
    measurementId: "G-CQ72KCG5TE"
  };
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();
const functions = firebase.app().functions("us-central1");
// The centre's Firebase project. These values are not secret: firestore.rules protects the data.
export const firebaseConfig = {
  apiKey: "AIzaSyDP6aSs_ykcJZJJxvgMXTHfvXgs02Wy220",
  authDomain: "new-mock-portal.firebaseapp.com",
  projectId: "new-mock-portal",
  appId: "1:635565221974:web:e031b3b8ee7cf29b1e33f7"
};

export const centreName = "High Score Educational Center";

// The four cabinets a new exam starts with. "headphones": every student's device plays the audio.
// "speakers": the teacher's computer plays it.
export const cabinets = [
  { id: "1", name: "Cabinet 1", audio: "headphones" },
  { id: "2", name: "Cabinet 2", audio: "headphones" },
  { id: "3", name: "Cabinet 3", audio: "speakers" },
  { id: "4", name: "Cabinet 4", audio: "speakers" }
];

export const emulator = false; // used only by the automatic tests

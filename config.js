// Paste the settings of your own Firebase project here (see README.md, step 2).
export const firebaseConfig = {
  apiKey: "PASTE-HERE",
  authDomain: "PASTE-HERE",
  projectId: "PASTE-HERE",
  appId: "PASTE-HERE"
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

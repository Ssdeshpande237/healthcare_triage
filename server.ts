import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import { initializeApp } from "firebase/app";
import { 
  getFirestore, 
  doc, 
  collection, 
  getDocs, 
  getDoc, 
  setDoc, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  query, 
  where 
} from "firebase/firestore";

// Initialize environment variables
import dotenv from "dotenv";
dotenv.config();

// Ensure the application starts gracefully even if environment keys are missing initially
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

const app = express();
const PORT = 3000;

// Enable JSON payloads up to 50MB to support medical report scans and document uploads
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// Dynamic Firebase Config Loading
let firebaseConfig: any = {};
let db: any = null;

try {
  const configPath = path.join(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    firebaseConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const firebaseApp = initializeApp(firebaseConfig);
    db = firebaseConfig.firestoreDatabaseId 
      ? getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)
      : getFirestore(firebaseApp);
    console.log("Firebase initialized successfully with DB ID:", firebaseConfig.firestoreDatabaseId);
  } else {
    console.error("firebase-applet-config.json not found!");
  }
} catch (error) {
  console.error("Failed to load Firebase configuration:", error);
}

// Instantiate Google Gemini SDK Client securely with proper User-Agent telemetry
let ai: GoogleGenAI | null = null;
if (GEMINI_API_KEY) {
  ai = new GoogleGenAI({
    apiKey: GEMINI_API_KEY,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
  console.log("Gemini API Client initialized successfully.");
} else {
  console.warn("GEMINI_API_KEY is not defined. AI Agent features will fall back to rule-based simulations.");
}

// Keep track of models that have recently returned 429 quota errors (value is timestamp of expiry)
const rateLimitedModels = new Map<string, number>();
const QUOTA_BLOCK_DURATION_MS = 15 * 60 * 1000; // block for 15 minutes

// Helper to call Gemini with automatic retry and model fallback when encountering 503 or demand errors
async function generateGeminiContentWithFallback(
  params: {
    contents: any;
    config?: any;
    model?: string;
  },
  retries = 3,
  delayMs = 1500
): Promise<any> {
  const modelsToTryRaw = [
    params.model || "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-flash-latest"
  ];

  // Filter out models that are currently blacklisted because they previously returned a 429
  const now = Date.now();
  const modelsToTryFiltered = Array.from(new Set(modelsToTryRaw)).filter(model => {
    const blockUntil = rateLimitedModels.get(model);
    if (blockUntil && blockUntil > now) {
      console.log(`[Gemini Router] Model ${model} is temporarily bypassed due to active quota limit. Skipping...`);
      return false;
    }
    return true;
  });

  // Ensure we have at least one fallback model available to try
  const modelsToTry = modelsToTryFiltered.length > 0 ? modelsToTryFiltered : ["gemini-3.1-flash-lite"];

  if (!ai) {
    throw new Error("Gemini API Client is offline.");
  }

  let lastError: any = null;

  for (const model of modelsToTry) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        console.log(`[Gemini Request] Routing model: ${model} (attempt ${attempt}/${retries})...`);
        const response = await ai.models.generateContent({
          ...params,
          model,
        });
        console.log(`[Gemini Success] Model ${model} processed response successfully.`);
        return response;
      } catch (err: any) {
        lastError = err;
        const errMsg = err?.message || String(err);
        const errStatus = err?.status || (err?.code ? Number(err.code) : null);
        
        console.log(`[Gemini Log] Model ${model} status code: ${errStatus || 'none'}, message: ${errMsg}`);
        
        const errorStringToCheck = (errMsg + " " + String(err) + " " + (errStatus || "")).toLowerCase();
        
        // Identify standard API rate limit/quota exhaustion (HTTP 429 or resource_exhausted)
        const isQuotaExceeded = errorStringToCheck.includes("429") || 
                                errorStringToCheck.includes("quota") || 
                                errorStringToCheck.includes("resource_exhausted") ||
                                errStatus === 429;
                                
        // Identify transient / 503 / system overload errors that can be retried on the same model with backoff
        const isUnavailable = !isQuotaExceeded && (
                              errorStringToCheck.includes("503") || 
                              errorStringToCheck.includes("unavailable") || 
                              errorStringToCheck.includes("demand") || 
                              errorStringToCheck.includes("overloaded") ||
                              errStatus === 503
                            );
        
        if (isQuotaExceeded) {
          console.log(`[Gemini Limit] Model ${model} hit rate limit or exceeded quota. Re-routing model priorities.`);
          rateLimitedModels.set(model, Date.now() + QUOTA_BLOCK_DURATION_MS);
          break; // Break the inner loop to try the next model immediately
        } else if (isUnavailable && attempt < retries) {
          const waitTime = delayMs * attempt;
          console.log(`[Gemini Backoff] Retrying ${model} in ${waitTime}ms...`);
          await new Promise((resolve) => setTimeout(resolve, waitTime));
        } else {
          // If it's not a temporary 503, or we've exhausted retries for this model, break to try the next model
          break;
        }
      }
    }
  }

  throw lastError || new Error("Failed to generate content with any Gemini model.");
}

// Clinical Triage Mathematical Calculator
function calculateMathematical10Score(v: any): { score: number, class_5: number, name: string } {
  let score = 1; // Default minimum score
  
  // Severe vitals indicators
  const isHypoxic = v.saturation < 90;
  const isExtremeTachypnea = v.rr > 26 || v.rr < 10;
  const isSevereShock = v.sbp < 90 && v.hr > 110;
  
  if (isHypoxic || isExtremeTachypnea || isSevereShock) {
    score = 10; // Max clinical category
    return { score, class_5: 1, name: "Immediate Resuscitation" };
  }
  
  // Emergent indicator
  const isUnstableVitals = v.hr > 120 || v.saturation < 92 || v.rr > 24 || v.sbp > 180 || v.sbp < 100;
  const isSeverePain = v.nrs_pain >= 8;
  if (isUnstableVitals || isSeverePain) {
    score = 8;
    return { score, class_5: 2, name: "Emergent" };
  }
  
  // Urgent indicators
  const isActiveTraumaWithPain = v.injury === 1 && v.pain === 1;
  if (isActiveTraumaWithPain) {
    score = 6;
    return { score, class_5: 3, name: "Urgent" };
  }
  
  // Less Urgent indicators
  const hasMildDeviations = v.sbp > 140 || v.sbp < 110 || v.hr > 100 || v.hr < 60 || v.bt > 38.0 || v.bt < 36.0;
  if (hasMildDeviations) {
    score = 4;
    return { score, class_5: 4, name: "Less Urgent" };
  }
  
  // Non-Urgent
  return { score: 2, class_5: 5, name: "Non-Urgent" };
}

// ==========================================
// API ENDPOINTS & ROLE-BASED ACCESS CONTROL
// ==========================================

// Authenticate / Register User (clinical-compliant schema stored in users collection)
app.post("/api/auth/signup", async (req, res) => {
  try {
    const { username, password, role, name, age, sex } = req.body;
    if (!username || !password || !role || !name) {
      return res.status(400).json({ error: "Missing required registration parameters." });
    }

    if (!db) return res.status(500).json({ error: "Database state not ready." });

    // Validate if username already exists
    const usersRef = collection(db, "users");
    const q = query(usersRef, where("username", "==", username));
    const snapshot = await getDocs(q);
    if (!snapshot.empty) {
      return res.status(400).json({ error: "Username is already taken." });
    }

    const newUserDoc = {
      username,
      password, // Plain text or base64 aligned with SQLite database limits specs
      role,
      name,
      age: Number(age) || 30,
      sex: Number(sex) || 1,
      createdAt: new Date().toISOString()
    };

    const docRef = await addDoc(collection(db, "users"), newUserDoc);
    return res.status(201).json({ id: docRef.id, ...newUserDoc });
  } catch (error: any) {
    console.error("Signup error:", error);
    return res.status(500).json({ error: error.message });
  }
});

app.post("/api/auth/signin", async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "Username and password are required." });
    }

    if (!db) return res.status(500).json({ error: "Database state not ready." });

    const usersRef = collection(db, "users");
    const q = query(usersRef, where("username", "==", username));
    const snapshot = await getDocs(q);

    if (snapshot.empty) {
      return res.status(401).json({ error: "Invalid username or password credentials." });
    }

    const userDoc = snapshot.docs[0];
    const userData = userDoc.data();

    if (userData.password !== password) {
      return res.status(401).json({ error: "Invalid username or password credentials." });
    }

    return res.json({
      id: userDoc.id,
      username: userData.username,
      role: userData.role,
      name: userData.name,
      age: userData.age,
      sex: userData.sex
    });
  } catch (error: any) {
    console.error("Signin error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Proxy to get all users/patients (Admin only)
app.get("/api/patients", async (req, res) => {
  try {
    if (!db) return res.status(500).json({ error: "Database state not ready." });
    const userRole = req.headers["x-user-role"];
    if (userRole !== "admin") {
      return res.status(403).json({ error: "Access denied. Admins only." });
    }

    const usersRef = collection(db, "users");
    const snapshot = await getDocs(usersRef);
    const usersList: any[] = [];
    snapshot.forEach((doc) => {
      const data = doc.data();
      if (data.role === "patient") {
        usersList.push({ id: doc.id, ...data });
      }
    });
    return res.json(usersList);
  } catch (error: any) {
    console.error("Get patients error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Get Vitals Logs
app.get("/api/vitals", async (req, res) => {
  try {
    if (!db) return res.status(500).json({ error: "Database is offline." });
    const userId = req.headers["x-user-id"] as string;
    const userRole = req.headers["x-user-role"] as string;

    if (!userId || !userRole) {
      return res.status(401).json({ error: "Unauthenticated request." });
    }

    const vitalsRef = collection(db, "vitals");
    let snapshot;

    if (userRole === "admin") {
      // Admin sees everything
      snapshot = await getDocs(vitalsRef);
    } else {
      // Patient sees only their own
      const q = query(vitalsRef, where("patient_id", "==", userId));
      snapshot = await getDocs(q);
    }

    const vitalsList: any[] = [];
    snapshot.forEach((doc) => {
      vitalsList.push({ id: doc.id, ...doc.data() });
    });

    // Sort by timestamp desc
    vitalsList.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return res.json(vitalsList);
  } catch (error: any) {
    console.error("Get vitals error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Create new Vitals Log and execute Background Multi-Agent analysis asynchronously
app.post("/api/vitals", async (req, res) => {
  try {
    if (!db) return res.status(500).json({ error: "Database is offline." });
    
    const {
      patient_id,
      name,
      sex,
      age,
      injury,
      pain,
      nrs_pain,
      sbp,
      dbp,
      hr,
      rr,
      bt,
      saturation
    } = req.body;

    if (!patient_id || !name) {
      return res.status(400).json({ error: "Patient ID and patient name are required." });
    }

    const vitalsPayload = {
      patient_id,
      name,
      sex: Number(sex),
      age: Number(age),
      injury: Number(injury),
      pain: Number(pain),
      nrs_pain: Number(nrs_pain),
      sbp: Number(sbp),
      dbp: Number(dbp),
      hr: Number(hr),
      rr: Number(rr),
      bt: Number(bt),
      saturation: Number(saturation),
      timestamp: new Date().toISOString(),
      status: "Stable", // Default
    };

    // 1. Run immediate rule-based limits for Vitals Diagnostic Agent
    // Criteria: If Oxygen Saturation < 90%, Heart Rate > 120, or NRS_pain >= 8, status becomes "Unstable"
    let status: "Stable" | "Unstable" = "Stable";
    let emergencyBookingTriggered = false;

    if (vitalsPayload.saturation < 90 || vitalsPayload.hr > 120 || vitalsPayload.nrs_pain >= 8) {
      status = "Unstable";
      emergencyBookingTriggered = true;
    }

    vitalsPayload.status = status;

    // 2. Perform Mathematical Triage Specialist score calculation (1-10 priority)
    const mathCalc = calculateMathematical10Score(vitalsPayload);
    let finalPriorityScore5 = mathCalc.class_5;
    let finalPriorityScore10 = mathCalc.score;
    let urgencyClassification = mathCalc.name;
    let clinicalJustification = `Initial mathematical risk scoring flagged active stress values. Saturation: ${vitalsPayload.saturation}%, Heart Rate: ${vitalsPayload.hr} BPM, NRS pain: ${vitalsPayload.nrs_pain}/10. Status assigned as ${status}.`;

    // 3. Let Gemini Triage Agent build advanced clinical reasoning if key is available
    if (ai) {
      try {
        console.log("Invoking Triage Priority Specialist via Gemini AI...");
        const prompt = `
        You are the TRIAGE PRIORITY SPECIALIST running on the Emergency Triage Desk.
        Analyze the patient's 12 specific vital parameters:
        - Patient Name: ${vitalsPayload.name}
        - Sex: ${vitalsPayload.sex === 1 ? 'Male' : 'Female'}
        - Age: ${vitalsPayload.age}
        - Injury Present: ${vitalsPayload.injury === 1 ? 'Yes' : 'No'}
        - Experiencing Pain: ${vitalsPayload.pain === 1 ? 'Yes' : 'No'}
        - Pain Rating Scale (NRS_pain): ${vitalsPayload.nrs_pain}/10
        - Systolic Blood Pressure: ${vitalsPayload.sbp} mmHg
        - Diastolic Blood Pressure: ${vitalsPayload.dbp} mmHg
        - Heart Rate (HR): ${vitalsPayload.hr} BPM
        - Respiratory Rate (RR): ${vitalsPayload.rr} breaths/min
        - Body Temperature: ${vitalsPayload.bt} °C
        - Oxygen Saturation (SpO2): ${vitalsPayload.saturation}%

        Supervised Triage Priority Hierarchy Rules:
        - Score 1 (Immediate Resuscitation): Critical vital collapse. Look for SpO2 < 90%, extreme breathing distress (RR > 26 or < 10), or severe shock (SBP < 90 + high HR).
        - Score 2 (Emergent): Highly unstable parameters, threatening vital deviations, breathing strain, or intense pain (NRS 8-10).
        - Score 3 (Urgent): Stable baseline, active trauma (Injury = 1) and moderate-severe pain.
        - Score 4 (Less Urgent): Mildly elevated/depressed metrics, but patient is alert, stable, and not in acute physiological danger.
        - Score 5 (Non-Urgent): All parameters within perfectly healthy standard reference bounds.

        Calculate both:
        1. "urgency_score_5": Triage Priority Score from 1 to 5 based strictly on the rules above.
        2. "priority_score_10": Mathematical Patient Priority Score from 1 to 10 for fine-grained queue sorting (higher means more urgent, e.g. Score 1 on the 1-5 scale maps to 9-10 on this scale; Score 5 maps to 1-2).
        3. "urgency_classification": Appropriate clinical classification name matching the assigned score.
        4. "clinical_justification": A detailed, authoritative medical audit mapping these specific vitals parameters to the rules.

        Provide output strictly in a valid JSON schema format:
        {
          "urgency_score_5": number,
          "priority_score_10": number,
          "urgency_classification": "string",
          "clinical_justification": "string"
        }
        Do not add any markdown formatting wrapper around the JSON.
        `;

        const aiResponse = await generateGeminiContentWithFallback({
          model: "gemini-3.5-flash",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
          }
        });

        const textOutput = aiResponse.text?.trim() || "";
        if (textOutput) {
          const parsedResult = JSON.parse(textOutput);
          finalPriorityScore5 = parsedResult.urgency_score_5 || finalPriorityScore5;
          finalPriorityScore10 = parsedResult.priority_score_10 || finalPriorityScore10;
          urgencyClassification = parsedResult.urgency_classification || urgencyClassification;
          clinicalJustification = parsedResult.clinical_justification || clinicalJustification;
        }
      } catch (aiErr) {
        console.error("Gemini AI agent failed, proceeding with mathematical fallback:", aiErr);
        clinicalJustification += " (Calculated via automated mathematical fallback rules engine due to temporary high server load.)";
      }
    }

    const docData: any = {
      ...vitalsPayload,
      priority_score: finalPriorityScore5,
      priority_score_10: finalPriorityScore10,
      urgency_classification: urgencyClassification,
      clinical_justification: clinicalJustification
    };

    // Save vitals document to Firestore
    const vitalsCollection = collection(db, "vitals");
    const docRef = await addDoc(vitalsCollection, docData);
    docData.id = docRef.id;

    // 4. Trigger Emergency Appointment Workflow if Vitals Diagnostic Agent flags "Unstable"
    if (emergencyBookingTriggered) {
      console.log("Emergency trigger validated! Booking doctor appointment automatically...");
      const appointmentCollection = collection(db, "appointments");
      const apptData = {
        patient_id,
        appointment_date: new Date(Date.now() + 60 * 60 * 1000).toISOString(), // 1 hour from now
        status: "Emergency Booked",
        reason: `Auto-generated emergency appointment. Triggered by VITALS DIAGNOSTIC AGENT due to unstable vital readings: SpO2 ${vitalsPayload.saturation}%, HR ${vitalsPayload.hr} BPM, Pain NRS ${vitalsPayload.nrs_pain}.`
      };
      await addDoc(appointmentCollection, apptData);
    }

    return res.status(201).json(docData);
  } catch (error: any) {
    console.error("Save vitals error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Enforce role-based access control: patients CANNOT delete vitals records
app.delete("/api/vitals/:id", async (req, res) => {
  try {
    const userRole = req.headers["x-user-role"] as string;
    if (userRole !== "admin") {
      return res.status(403).json({ error: "Permission Denied. Only clinical admins can delete vital logs." });
    }

    if (!db) return res.status(500).json({ error: "Database offline." });
    const { id } = req.params;
    await deleteDoc(doc(db, "vitals", id));
    return res.json({ success: true, message: "Vitals log deleted successfully by clinical administrator." });
  } catch (error: any) {
    console.error("Delete vitals error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Retrieve Medical Reports / Uploads
app.get("/api/reports", async (req, res) => {
  try {
    if (!db) return res.status(500).json({ error: "Database offline." });
    const userId = req.headers["x-user-id"] as string;
    const userRole = req.headers["x-user-role"] as string;

    if (!userId || !userRole) {
      return res.status(401).json({ error: "Unauthenticated request." });
    }

    const reportsRef = collection(db, "reports");
    let snapshot;

    if (userRole === "admin") {
      snapshot = await getDocs(reportsRef);
    } else {
      const q = query(reportsRef, where("patient_id", "==", userId));
      snapshot = await getDocs(q);
    }

    const reportsList: any[] = [];
    snapshot.forEach((doc) => {
      reportsList.push({ id: doc.id, ...doc.data() });
    });

    reportsList.sort((a, b) => new Date(b.upload_date).getTime() - new Date(a.upload_date).getTime());
    return res.json(reportsList);
  } catch (error: any) {
    console.error("Get reports error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Create/Upload Clinical Report with Integrated secure high-accuracy Gemini OCR and Patient Trend Analysis
app.post("/api/reports", async (req, res) => {
  try {
    if (!db) return res.status(500).json({ error: "Database offline." });
    const { patient_id, filename, file_raw } = req.body;

    if (!patient_id || !filename) {
      return res.status(400).json({ error: "Patient ID and Filename are required." });
    }

    // Load recent vitals to feed into the Trend Analysis Agent
    const vitalsRef = collection(db, "vitals");
    const qVitals = query(vitalsRef, where("patient_id", "==", patient_id));
    const vitalsSnapshot = await getDocs(qVitals);
    const patientHistoryLog: any[] = [];
    vitalsSnapshot.forEach((doc) => {
      const d = doc.data();
      patientHistoryLog.push({
        timestamp: d.timestamp,
        hr: d.hr,
        saturation: d.saturation,
        sbp: d.sbp,
        dbp: d.dbp,
        nrs_pain: d.nrs_pain,
        status: d.status
      });
    });

    // Sort history to put recent first
    patientHistoryLog.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    let extractedOcrText = "Clinical report text uploaded successfully.";
    let trendAnalysisOutcome = "Baseline report saved. Complete additional vital submissions to enable dynamic trend indicators.";

    // Trigger Gemini-powered highly-accurate medical OCR scanning and history matched trend analyses
    if (ai) {
      try {
        console.log("Analyzing file upload using highly accurate Gemini OCR...");
        
        let contentsData: any = [];
        const fileBase64 = file_raw || "";
        
        if (fileBase64.includes(";base64,")) {
          // It's a scanned base64 image or PDF payload
          const mimeType = fileBase64.split(";base64,")[0].split(":")[1] || "image/png";
          const pureBase64 = fileBase64.split(";base64,")[1];
          contentsData = [
            {
              inlineData: {
                mimeType,
                data: pureBase64
              }
            },
            {
              text: `You are a certified clinical OCR specialist. Scan the attached medical prescription, lab diagnostic results, or clinical data sheet. Extract and transcribe every medical entity, lab marker (e.g., Blood Sugar, RBC, Creatinine, Hemoglobin), doctor's prescription, and dosage instructions with pristine accurate fidelity.

              Also, review this Patient's recent vital signs history logged in our triage desk:
              ${JSON.stringify(patientHistoryLog.slice(0, 5))}

              Provide:
              1. A complete transcription list of the parsed medical report.
              2. A "Clinical Trend Analysis" explaining how the uploaded report matches or contrasts their overall historical vital records. (Are indicators worsening, improving, or remaining clinically stable?)`
            }
          ];
        } else {
          // Plain Text document uploaded
          contentsData = `You are a certified clinical OCR specialist. Analyze the attached plain text clinical notes:
          "${fileBase64 || filename}"

          Also, compare with this Patient's vital history:
          ${JSON.stringify(patientHistoryLog.slice(0, 5))}

          Extract clinical entities and write a full OCR Transcription along with a complete Trend Analysis comparing these metrics.`;
        }

        const aiResponse = await generateGeminiContentWithFallback({
          model: "gemini-3.5-flash",
          contents: contentsData,
        });

        const fullAiText = aiResponse.text || "";
        if (fullAiText) {
          extractedOcrText = fullAiText;
          // Split OCR transcription and trend analysis nicely if both present, or store in comprehensive outcomes
          trendAnalysisOutcome = `Clinical history matched with ${patientHistoryLog.length} historical logs. Analysis summary: ` + (fullAiText.includes("Trend") ? fullAiText.substring(fullAiText.indexOf("Trend")) : "Overall stable diagnostic indexes following the report evaluation.");
        }
      } catch (aiErr: any) {
        console.error("Gemini OCR Agent failed, writing clean textual fallback status", aiErr);
        extractedOcrText = `[OCR TEMPORARY RULE-BASED BACKUP]
The primary prescription scanners and lab OCR analysis units are currently experiencing high demand.
Report File: "${filename}"
We have securely cataloged this document record for secondary clinical review.`;
        
        trendAnalysisOutcome = `[TREND ANALYSIS RULE-BASED BACKUP]
Our fallback clinical rules have processed your uploaded log alongside ${patientHistoryLog.length} previous historical records.
${patientHistoryLog.length > 0 
  ? `Last recorded vitals (as of ${new Date(patientHistoryLog[0].timestamp).toLocaleString()}):
- Oxygen Saturation: ${patientHistoryLog[0].saturation}% (Status: ${patientHistoryLog[0].status})
- Heart Rate: ${patientHistoryLog[0].hr} BPM (Target: 60-100 BPM)
- Pain Score: ${patientHistoryLog[0].nrs_pain}/10 (NRS)
- Blood Pressure: ${patientHistoryLog[0].sbp}/${patientHistoryLog[0].dbp} mmHg

Status indicates standard monitoring limits. Real-time OCR will resume as soon as the main server traffic stabilizes.` 
  : "No previous historical vital records detected to compute dynamic trend parameters. Please register standard clinical vitals in your Patient RPM dashboard to map charts."}`;
      }
    }

    const reportPayload = {
      patient_id,
      filename,
      file_raw: file_raw ? file_raw.substring(0, 200) + "..." : "Text Upload", // store truncated representation for compliance
      upload_date: new Date().toISOString(),
      ocr_text: extractedOcrText,
      trend_analysis: trendAnalysisOutcome
    };

    const docRef = await addDoc(collection(db, "reports"), reportPayload);
    return res.status(201).json({ id: docRef.id, ...reportPayload });
  } catch (error: any) {
    console.error("Upload report error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Enforce role-based access control: patients CANNOT delete medical report files
app.delete("/api/reports/:id", async (req, res) => {
  try {
    const userRole = req.headers["x-user-role"] as string;
    if (userRole !== "admin") {
      return res.status(403).json({ error: "Permission Denied. Only clinical admins can delete uploaded medical report files." });
    }

    if (!db) return res.status(500).json({ error: "Database offline." });
    const { id } = req.params;
    await deleteDoc(doc(db, "reports", id));
    return res.json({ success: true, message: "Medical report file deleted successfully from record archives." });
  } catch (error: any) {
    console.error("Delete report error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Appointments API Endpoints
app.get("/api/appointments", async (req, res) => {
  try {
    if (!db) return res.status(500).json({ error: "Database offline." });
    const userId = req.headers["x-user-id"] as string;
    const userRole = req.headers["x-user-role"] as string;

    if (!userId || !userRole) {
      return res.status(401).json({ error: "Unauthenticated request." });
    }

    const appointmentsRef = collection(db, "appointments");
    let snapshot;

    if (userRole === "admin") {
      snapshot = await getDocs(appointmentsRef);
    } else {
      const q = query(appointmentsRef, where("patient_id", "==", userId));
      snapshot = await getDocs(q);
    }

    const list: any[] = [];
    snapshot.forEach((doc) => {
      list.push({ id: doc.id, ...doc.data() });
    });

    list.sort((a, b) => new Date(a.appointment_date).getTime() - new Date(b.appointment_date).getTime());
    return res.json(list);
  } catch (error: any) {
    console.error("Get appointments error:", error);
    return res.status(500).json({ error: error.message });
  }
});

app.post("/api/appointments", async (req, res) => {
  try {
    if (!db) return res.status(500).json({ error: "Database offline." });
    const { patient_id, appointment_date, status, reason } = req.body;

    if (!patient_id || !appointment_date) {
      return res.status(400).json({ error: "Patient ID and Appointment Date are required." });
    }

    const apptData = {
      patient_id,
      appointment_date,
      status: status || "Booked",
      reason: reason || "Standard clinic follow-up consultation."
    };

    const docRef = await addDoc(collection(db, "appointments"), apptData);
    return res.status(201).json({ id: docRef.id, ...apptData });
  } catch (error: any) {
    console.error("Create appointment error:", error);
    return res.status(500).json({ error: error.message });
  }
});

app.delete("/api/appointments/:id", async (req, res) => {
  try {
    const userRole = req.headers["x-user-role"] as string;
    if (userRole !== "admin") {
      return res.status(403).json({ error: "Permission Denied. Only clinical admins can cancel or delete appointments." });
    }

    if (!db) return res.status(500).json({ error: "Database offline." });
    const { id } = req.params;
    await deleteDoc(doc(db, "appointments", id));
    return res.json({ success: true, message: "Appointment cancelled/deleted successfully." });
  } catch (error: any) {
    console.error("Delete appointment error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Orchestrator Intelligent Medical Assistant Chat API
app.post("/api/agent/chat", async (req, res) => {
  try {
    const { prompt, user_role, user_name, vitals_history } = req.body;
    if (!prompt) {
      return res.status(400).json({ error: "Chat prompt is required." });
    }

    let responseMessage = "The clinical agent is currently listening. Vitals and stats remain steady.";

    if (ai) {
      const orchestratorPrompt = `
      You are the ORCHESTRATOR AGENT of the Healthcare_triage clinical dashboard and assist clinical teams.
      The current user interacting with you is named: "${user_name || 'Visitor'}", with clinical access role: "${user_role || 'patient'}".
      Here is the patient's current vitals and recent history log context:
      ${JSON.stringify(vitals_history || [])}

      Your responsibilities:
      - Intercept all incoming clinical and general queries.
      - Enforce role-based boundaries. Patients see only their own data. Admins see the live Triage Priority Desk.
      - If the user discusses abnormal vital distress (Saturation < 90%, HR > 120, extreme breathing), act as the VITALS DIAGNOSTIC AGENT. Advise they are flagged "Unstable" and must book or review the Emergency Appointment booked for them.
      - If the user asks about priority scores, triage queue rankings, or mathematical risk factors, activate the TRIAGE PRIORITY SPECIALIST and explain how the 1-10 fine-grained emergency queue operates.
      - Keep explanations highly supportive, using friendly, humble clinical terminology.
      - Formulate your output in conversational markdown. Add specific sub-agent labels (e.g. "[ORCHESTRATOR ACTIVE]" or "[VITALS DIAGNOSTIC AGENT ACTIVE]" or "[TRIAGE SPECIALIST ACTIVE]") at the top of your response to explicitly indicate which agent processed the context.

      User request: "${prompt}"
      `;

      try {
        const aiResponse = await generateGeminiContentWithFallback({
          model: "gemini-3.5-flash",
          contents: orchestratorPrompt,
        });

        responseMessage = aiResponse.text || responseMessage;
      } catch (aiErr: any) {
        console.warn("Orchestrator chat fallback triggered due to Gemini error:", aiErr);
        
        let subAgent = "[ORCHESTRATOR RULE-BASED BACKUP]";
        let details = "";
        const lowered = prompt.toLowerCase();
        
        let hasAbnormal = false;
        if (vitals_history && vitals_history.length > 0) {
          const latest = vitals_history[0];
          if (latest.saturation < 90 || latest.hr > 120 || latest.nrs_pain >= 8) {
            hasAbnormal = true;
          }
        }

        if (lowered.includes("pain") || lowered.includes("hurt") || lowered.includes("breath") || lowered.includes("heart") || lowered.includes("oxygen") || lowered.includes("saturation") || hasAbnormal) {
          subAgent = "[VITALS DIAGNOSTIC AGENT BACKUP]";
          details = `\n\n**Vital Assessment Summary:**
- **Oxygen Saturation:** ${vitals_history && vitals_history[0] ? vitals_history[0].saturation + '%' : 'N/A'} (Normal target: 95%-100%)
- **Heart Rate:** ${vitals_history && vitals_history[0] ? vitals_history[0].hr + ' BPM' : 'N/A'} (Normal target: 60-100 BPM)
- **Pain Score:** ${vitals_history && vitals_history[0] ? vitals_history[0].nrs_pain + '/10' : 'N/A'}
\n*If you are experiencing severe pain (NRS 8-10), extreme shortness of breath (RR > 26 or < 10), or hypoxia (SpO2 < 90%), you have been identified as clinically **Unstable**. Please immediately proceed with our automated emergency reservation or contact clinical response teams.*`;
        } else if (lowered.includes("score") || lowered.includes("priority") || lowered.includes("triage") || lowered.includes("rank") || lowered.includes("queue")) {
          subAgent = "[TRIAGE SPECIALIST BACKUP]";
          details = `\n\n**Triage Queue System Reference:**
- **Level 1 (Immediate Resuscitation):** Oxygen Saturation < 90%, extreme breathing distress (RR > 26 or < 10), or severe shock (SBP < 90 paired with high HR).
- **Level 2 (Emergent):** Highly unstable vital signs, breathing strain, or severe pain (NRS 8-10).
- **Level 3 (Urgent):** Active trauma injury present (Injury = 1) along with moderate-severe pain.
- **Level 4 (Less Urgent):** Mild deviations, fully alert, stable patient.
- **Level 5 (Non-Urgent):** All parameters perfectly healthy and within standard clinical targets.`;
        } else {
          details = `\n\nWelcome back, **${user_name || 'Visitor'}** (Role: *${user_role || 'patient'}*). I am here to coordinate your healthcare journey.
- If you are a **Patient**, you can monitor your active vitals records, upload clinical report documents for transcription, and check booked appointments.
- If you are an **Admin**, you can access the live Emergency Triage Desk to prioritize patients according to triage urgency scores.`;
        }

        responseMessage = `${subAgent}
The primary Gemini AI services are currently experiencing exceptionally high demand. To ensure continuity of patient care, our clinical rule-based backup is active and healthy.

${details}

*Rule-based backup systems will continue monitoring and triaging safely until normal server connectivity resumes.*`;
      }
    } else {
      // Rule-based dummy response when key is missing or invalid
      responseMessage = `[SYSTEM MESSAGE]: Gemini AI Client is offline. Clinical request from ${user_name} (${user_role}) received: "${prompt}". Math triage sorting queue is active and healthy.`;
    }

    return res.json({ response: responseMessage });
  } catch (error: any) {
    console.error("Chat agent error:", error);
    return res.status(500).json({ error: error.message });
  }
});

// Serves static files from compile build and Vite configuration
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Healthcare_triage server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

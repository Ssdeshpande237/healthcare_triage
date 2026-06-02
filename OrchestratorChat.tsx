import React, { useState, useEffect } from "react";
import { 
  Activity, 
  Heart, 
  Users, 
  LogOut, 
  ShieldCheck, 
  Cpu, 
  ArrowRight,
  Sparkles
} from "lucide-react";
import { User, Vitals, Report, Appointment } from "./types";
import ClinicAuth from "./components/ClinicAuth";
import PatientRPM from "./components/PatientRPM";
import AdminTriage from "./components/AdminTriage";
import OrchestratorChat from "./components/OrchestratorChat";

export default function App() {
  // Application authentication states (persistent across reloads)
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    const saved = localStorage.getItem("ht_session_user");
    return saved ? JSON.parse(saved) : null;
  });

  // Home Screen active entry selection state
  const [activeEntry, setActiveEntry] = useState<'RPM' | 'Triage' | null>(null);
  const [showAuthFlow, setShowAuthFlow] = useState(false);

  // Unified global data arrays
  const [vitalsList, setVitalsList] = useState<Vitals[]>([]);
  const [reportsList, setReportsList] = useState<Report[]>([]);
  const [appointmentsList, setAppointmentsList] = useState<Appointment[]>([]);
  const [patientDirectory, setPatientDirectory] = useState<User[]>([]); // Admin view

  // Load metrics from server
  const fetchGlobalData = async () => {
    if (!currentUser) return;
    
    const headers = {
      "x-user-id": currentUser.id,
      "x-user-role": currentUser.role
    };

    try {
      // 1. Fetch Vitals Logs
      const vitalsRes = await fetch("/api/vitals", { headers });
      if (vitalsRes.ok) {
        const vitals = await vitalsRes.json();
        setVitalsList(vitals);
      }

      // 2. Fetch Scanned Document Reports
      const reportsRes = await fetch("/api/reports", { headers });
      if (reportsRes.ok) {
        const reports = await reportsRes.json();
        setReportsList(reports);
      }

      // 3. Fetch Scheduled appointments
      const apptRes = await fetch("/api/appointments", { headers });
      if (apptRes.ok) {
        const appts = await apptRes.json();
        setAppointmentsList(appts);
      }

      // 4. If Clinician is Admin, load complete Registered Patients Directory
      if (currentUser.role === "admin") {
        const patientsRes = await fetch("/api/patients", {
          headers: { "x-user-role": "admin" }
        });
        if (patientsRes.ok) {
          const directory = await patientsRes.json();
          setPatientDirectory(directory);
        }
      }
    } catch (err) {
      console.error("Clinical fetching failed:", err);
    }
  };

  // Run data synchronization on auth load/refresh
  useEffect(() => {
    if (currentUser) {
      fetchGlobalData();
    } else {
      // Clear variables on logout
      setVitalsList([]);
      setReportsList([]);
      setAppointmentsList([]);
      setPatientDirectory([]);
    }
  }, [currentUser]);

  // Auth Handler Success
  const handleAuthSuccess = (authenticatedUser: User) => {
    localStorage.setItem("ht_session_user", JSON.stringify(authenticatedUser));
    setCurrentUser(authenticatedUser);
    setShowAuthFlow(false);
  };

  // Sign out
  const handleSignOut = () => {
    localStorage.removeItem("ht_session_user");
    setCurrentUser(null);
    setActiveEntry(null);
    setShowAuthFlow(false);
  };

  // Trigger Submits proxy from sub-components
  const handleAddVitals = async (vitalPayload: Partial<Vitals>) => {
    try {
      const res = await fetch("/api/vitals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(vitalPayload)
      });
      if (res.ok) {
        // Refresh local queues to see results instantaneously
        await fetchGlobalData();
      } else {
        const errData = await res.json();
        alert(`Failed to save vitals details: ${errData.error}`);
      }
    } catch (err: any) {
      console.error("Add vitals connection error:", err);
    }
  };

  const handleAddReport = async (filename: string, fileRaw: string) => {
    if (!currentUser) return;
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: currentUser.id,
          filename,
          file_raw: fileRaw
        })
      });
      if (res.ok) {
        await fetchGlobalData();
      } else {
        const errData = await res.json();
        alert(`Failed to scan report: ${errData.error}`);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddAppointment = async (date: string, reason: string) => {
    if (!currentUser) return;
    try {
      const res = await fetch("/api/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: currentUser.id,
          appointment_date: date,
          reason,
          status: "Booked"
        })
      });
      if (res.ok) {
        await fetchGlobalData();
      } else {
        const errData = await res.json();
        alert(`Booking failed: ${errData.error}`);
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Delete Action proxies (Restricted to clinicians role - RBAC checking is verified by Server!)
  const handleDeleteVital = async (id: string) => {
    if (!currentUser) return;
    try {
      const res = await fetch(`/api/vitals/${id}`, {
        method: "DELETE",
        headers: { "x-user-role": currentUser.role }
      });
      if (res.ok) {
        await fetchGlobalData();
      } else {
        const errData = await res.json();
        alert(`Error: ${errData.error}`);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteReport = async (id: string) => {
    if (!currentUser) return;
    try {
      const res = await fetch(`/api/reports/${id}`, {
        method: "DELETE",
        headers: { "x-user-role": currentUser.role }
      });
      if (res.ok) {
        await fetchGlobalData();
      } else {
        const errData = await res.json();
        alert(`Error: ${errData.error}`);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteAppointment = async (id: string) => {
    if (!currentUser) return;
    try {
      const res = await fetch(`/api/appointments/${id}`, {
        method: "DELETE",
        headers: { "x-user-role": currentUser.role }
      });
      if (res.ok) {
        await fetchGlobalData();
      } else {
        const errData = await res.json();
        alert(`Error: ${errData.error}`);
      }
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div id="healthcare-triage-root" className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between selection:bg-emerald-600 selection:text-white">
      {/* Clinician Hub Header */}
      <header id="clinical-header" className="bg-slate-900 border-b border-slate-850 px-6 py-4.5 flex items-center justify-between shadow-md">
        <div className="flex items-center gap-2.5">
          <div className="bg-emerald-950 p-2 rounded-xl border border-emerald-800 text-emerald-400">
            <Heart className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-mono tracking-wider font-semibold text-emerald-400">Clinical Desk Portal</span>
            <h1 className="text-white font-sans font-bold text-sm tracking-tight">Healthcare_triage</h1>
          </div>
        </div>

        {/* Global Action User State indicator */}
        {currentUser ? (
          <div className="flex items-center gap-4">
            <div className="hidden md:flex items-center gap-2.5 bg-slate-950 border border-slate-800 px-3.5 py-1.5 rounded-xl font-mono text-[11px]">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span className="text-slate-300 font-medium">{currentUser.name} ({currentUser.role.toUpperCase()})</span>
            </div>
            <button
              id="clinical-signout-btn"
              onClick={handleSignOut}
              className="bg-slate-950 border border-slate-800 text-slate-400 hover:text-rose-400 p-2.5 rounded-xl hover:border-rose-950 transition flex items-center justify-center gap-2 text-xs font-sans font-medium cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400">
            <Cpu className="w-4 h-4 text-slate-500" />
            <span>Multi-Agent System Locked</span>
          </div>
        )}
      </header>

      {/* Main clinical layout area */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-6 md:p-8 flex flex-col justify-center">
        {/* State A: Home Landing screen containing two distinct entry pathways */}
        {!currentUser && !showAuthFlow && (
          <div id="clinic-home-pane" className="max-w-3xl mx-auto space-y-10 text-center py-8">
            <div className="space-y-3.5">
              <span className="text-xs uppercase font-mono tracking-widest text-emerald-400 bg-emerald-950/40 border border-emerald-900/60 px-3 py-1 rounded-full w-fit mx-auto flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                Dual-Agent Medical Intelligence
              </span>
              <h2 className="text-white font-sans font-bold text-3xl md:text-4xl tracking-tight leading-tight">
                Healthcare Triage Portal & RPM Center
              </h2>
              <p className="text-slate-400 text-xs md:text-sm font-sans max-w-xl mx-auto leading-relaxed">
                A supervised clinical application bridging advanced remote telemetry and an emergency desk. Powered by background Orchestrator, Triage, and OCR Medical Diagnostic Agents.
              </p>
            </div>

            {/* Selection Buttons Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4">
              {/* Button Pathway 1: Remote Patient Monitoring (RPM) */}
              <button
                id="rpm-entrance-btn"
                onClick={() => {
                  setActiveEntry('RPM');
                  setShowAuthFlow(true);
                }}
                className="group bg-slate-900 border border-slate-850 hover:border-slate-700 rounded-2xl p-6.5 text-left transition duration-300 shadow-xl hover:shadow-2xl flex flex-col justify-between h-56 cursor-pointer"
              >
                <div className="bg-slate-950 border border-slate-800 p-3 rounded-2xl text-emerald-400 w-fit group-hover:bg-slate-900 group-hover:border-slate-750 transition duration-300">
                  <Activity className="w-6 h-6 animate-pulse" />
                </div>
                <div className="space-y-1.5 mt-4">
                  <h3 className="text-white font-sans font-semibold text-sm group-hover:text-emerald-300 transition flex items-center gap-1.5">
                    Remote Patient Monitoring (RPM)
                    <ArrowRight className="w-4 h-4 opacity-0 group-hover:opacity-100 group-hover:translate-x-1 transition-all duration-300" />
                  </h3>
                  <p className="text-slate-400 text-xs leading-relaxed">
                    Submit vital stats log parameters (Name, Sex, Age, Pain indices). Review custom health alerts and scanned diagnostics OCR mappings instantly.
                  </p>
                </div>
              </button>

              {/* Button Pathway 2: Triage Dashboard */}
              <button
                id="triage-entrance-btn"
                onClick={() => {
                  setActiveEntry('Triage');
                  setShowAuthFlow(true);
                }}
                className="group bg-slate-900 border border-slate-850 hover:border-slate-700 rounded-2xl p-6.5 text-left transition duration-300 shadow-xl hover:shadow-2xl flex flex-col justify-between h-56 cursor-pointer"
              >
                <div className="bg-slate-950 border border-slate-800 p-3 rounded-2xl text-rose-400 w-fit group-hover:bg-slate-900 group-hover:border-slate-750 transition duration-300">
                  <Users className="w-6 h-6" />
                </div>
                <div className="space-y-1.5 mt-4">
                  <h3 className="text-white font-sans font-semibold text-sm group-hover:text-rose-300 transition flex items-center gap-1.5">
                    Triage Dashboard
                    <ArrowRight className="w-4 h-4 opacity-0 group-hover:opacity-100 group-hover:translate-x-1 transition-all duration-300" />
                  </h3>
                  <p className="text-slate-400 text-xs leading-relaxed">
                    Access the Emergency Queue sorted from 10 down to 1. Consult clinical justifications generated by the specialized Triage Specialist Agent.
                  </p>
                </div>
              </button>
            </div>
          </div>
        )}

        {/* State B: Authentication Flow Display Screen */}
        {showAuthFlow && !currentUser && (
          <div className="flex justify-center items-center py-6">
            <ClinicAuth 
              defaultRole={activeEntry === 'RPM' ? 'patient' : 'admin'}
              onAuthSuccess={handleAuthSuccess}
              onCancel={() => {
                setShowAuthFlow(false);
                setActiveEntry(null);
              }}
            />
          </div>
        )}

        {/* State C: Active Clinical Dashboards */}
        {currentUser && (
          <div className="py-2.5">
            {currentUser.role === "patient" ? (
              // Active Patient RPM interface
              <PatientRPM 
                user={currentUser}
                vitalsList={vitalsList}
                reportsList={reportsList}
                appointmentsList={appointmentsList}
                onAddVitals={handleAddVitals}
                onAddReport={handleAddReport}
                onAddAppointment={handleAddAppointment}
              />
            ) : (
              // Active Admin Triage Priority interface
              <AdminTriage 
                patientsList={patientDirectory}
                vitalsList={vitalsList}
                reportsList={reportsList}
                appointmentsList={appointmentsList}
                onDeleteVital={handleDeleteVital}
                onDeleteReport={handleDeleteReport}
                onDeleteAppointment={handleDeleteAppointment}
                onAddVitals={handleAddVitals}
              />
            )}
            
            {/* Interactive Orchestrator AI Coprocessor Floating Chat panel */}
            <OrchestratorChat user={currentUser} vitalsHistory={vitalsList} />
          </div>
        )}
      </main>

      {/* Footer credits */}
      <footer id="clinical-footer" className="bg-slate-900 border-t border-slate-850 py-4.5 px-6 flex flex-col md:flex-row justify-between items-center text-[10px] text-slate-500 font-mono gap-3.5">
        <span>© 2026 Healthcare_triage Systems. All rights medical records are private.</span>
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse"></span>
          <span>Dual-Agent Diagnostic Node Active</span>
        </div>
      </footer>
    </div>
  );
}

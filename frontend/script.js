// Automatically detect API host: works locally and on ngrok/Render
const API_BASE = (window.location.protocol === "file:" || window.location.port === "5500")
    ? "http://127.0.0.1:8000"
    : window.location.origin;

const form = document.getElementById("predictionForm");
const resultBox = document.getElementById("result");
const cropSelect = document.getElementById("crop");
const yearInput = document.getElementById("year");
const areaInput = document.getElementById("area");
const submitBtn = document.getElementById("submitBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const historyBody = document.getElementById("historyBody");
const refreshHistoryBtn = document.getElementById("refreshHistoryBtn");
const clearHistoryBtn = document.getElementById("clearHistoryBtn");
const exportCsvBtn = document.getElementById("exportCsvBtn");
const toggleAdvancedBtn = document.getElementById("toggleAdvancedBtn");
const advancedFields = document.getElementById("advancedFields");
const themeToggleBtn = document.getElementById("themeToggleBtn");
const uncertaintyBody = document.getElementById("uncertaintyBody");

// Advanced input elements
const nitrogenInput = document.getElementById("nitrogen");
const phosphateInput = document.getElementById("phosphate");
const potashInput = document.getElementById("potash");
const pesticideInput = document.getElementById("pesticide");
const agriLandInput = document.getElementById("agriLand");
const arableLandInput = document.getElementById("arableLand");

// KPI elements
const kpiTotal = document.getElementById("kpiTotal");
const kpiCropCount = document.getElementById("kpiCropCount");

let editingId = null;
let latestHistory = [];
let latestAnalytics = null;
let cropChartInstance = null;
let trendChartInstance = null;
let featureChartInstance = null;
let uncertaintyChartInstance = null;

// --- Farmer Auth State ---
let authToken = localStorage.getItem("kisan_token") || null;
let currentUser = JSON.parse(localStorage.getItem("kisan_user") || "null");

function authHeaders(includeJson = false) {
    const headers = {};
    if (includeJson) headers["Content-Type"] = "application/json";
    if (authToken) headers["Authorization"] = `Bearer ${authToken}`;
    return headers;
}

// --- Tab Switching ---
document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
        document.querySelectorAll(".tab-panel").forEach(p => p.classList.add("hidden"));
        btn.classList.add("active");
        const target = document.getElementById(btn.dataset.tab);
        if (target) target.classList.remove("hidden");

        if (latestAnalytics) {
            renderAnalyticsCharts(latestAnalytics);
        }
    });
});

// --- Dark / Light Theme ---
function applyTheme(theme) {
    const isDark = theme === "dark";
    document.body.classList.toggle("dark-theme", isDark);
    if (themeToggleBtn) {
        themeToggleBtn.textContent = isDark ? "Light Mode" : "Dark Mode";
    }
    localStorage.setItem("agri_theme", theme);
    if (cropChartInstance || latestHistory.length > 0) {
        renderHistoryCharts(latestHistory);
    }
    if (latestAnalytics) {
        renderAnalyticsCharts(latestAnalytics);
    }
}

if (themeToggleBtn) {
    themeToggleBtn.addEventListener("click", () => {
        const nextTheme = document.body.classList.contains("dark-theme") ? "light" : "dark";
        applyTheme(nextTheme);
    });
}
applyTheme(localStorage.getItem("agri_theme") || "light");

// --- Collapsible Advanced Fields ---
if (toggleAdvancedBtn && advancedFields) {
    toggleAdvancedBtn.addEventListener("click", () => {
        const isHidden = advancedFields.classList.toggle("hidden");
        toggleAdvancedBtn.textContent = isHidden
            ? "Soil, Fertilizer & Land Details (Optional) +"
            : "Soil, Fertilizer & Land Details (Optional) −";
    });
}

// --- Load Crops ---
async function loadCrops() {
    try {
        const response = await fetch(`${API_BASE}/crops`);
        if (!response.ok) throw new Error("Failed to fetch crops");
        const data = await response.json();
        const crops = data.crops || [];

        if (kpiCropCount && data.total_crops) {
            kpiCropCount.textContent = `${data.total_crops} Crops · 36 Features`;
        }

        cropSelect.innerHTML = '<option value="">Choose a crop</option>';
        const priorityCrops = ["Rice", "Wheat", "Maize (corn)"];
        const remainingCrops = crops.filter(c => !priorityCrops.includes(c)).sort();

        priorityCrops.forEach(crop => {
            if (crops.includes(crop)) {
                const opt = document.createElement("option");
                opt.value = crop;
                opt.textContent = `★ ${crop}`;
                cropSelect.appendChild(opt);
            }
        });

        if (remainingCrops.length > 0) {
            const separator = document.createElement("option");
            separator.disabled = true;
            separator.textContent = "────────── All Crops ──────────";
            cropSelect.appendChild(separator);

            remainingCrops.forEach(crop => {
                const opt = document.createElement("option");
                opt.value = crop;
                opt.textContent = crop;
                cropSelect.appendChild(opt);
            });
        }

        cropSelect.value = "Rice";
    } catch (err) {
        console.warn("Could not load crops dynamically from backend, using default list:", err);
        cropSelect.innerHTML = `
            <option value="">Choose a crop</option>
            <option value="Rice" selected>Rice</option>
            <option value="Wheat">Wheat</option>
            <option value="Maize (corn)">Maize (corn)</option>
        `;
    }
}

// --- Load Analytics (/analytics) for Feature Engineering & Error Uncertainty ---
async function loadAnalytics() {
    try {
        const response = await fetch(`${API_BASE}/analytics`);
        if (!response.ok) throw new Error("Failed to load analytics");
        const data = await response.json();
        latestAnalytics = data;
        renderUncertaintyTable(data.high_uncertainty_crops || []);
        renderAnalyticsCharts(data);
    } catch (err) {
        console.warn("Could not load analytics:", err);
        if (uncertaintyBody) {
            uncertaintyBody.innerHTML = `<tr><td colspan="7" class="empty-state">Unable to load error analysis.</td></tr>`;
        }
    }
}

function renderUncertaintyTable(rows) {
    if (!uncertaintyBody) return;
    if (rows.length === 0) {
        uncertaintyBody.innerHTML = `<tr><td colspan="7" class="empty-state">No error analysis data available.</td></tr>`;
        return;
    }

    uncertaintyBody.innerHTML = rows.map((row, idx) => {
        const level = idx < 4
            ? `<span class="uncertainty-high">High Variability</span>`
            : `<span class="uncertainty-mod">Moderate Variability</span>`;
        return `
            <tr>
                <td><strong>${row.crop}</strong></td>
                <td>${row.samples}</td>
                <td>${Number(row.mean_yield).toLocaleString()}</td>
                <td class="yield-badge">${Number(row.mae).toLocaleString()}</td>
                <td>${Number(row.rmse).toLocaleString()}</td>
                <td>${Number(row.std_dev).toLocaleString()}</td>
                <td>${level}</td>
            </tr>
        `;
    }).join("");
}

function renderAnalyticsCharts(data) {
    if (typeof Chart === "undefined") return;
    const isDark = document.body.classList.contains("dark-theme");
    const textColor = isDark ? "#cbd5e1" : "#475569";
    const gridColor = isDark ? "rgba(148, 163, 184, 0.15)" : "rgba(148, 163, 184, 0.25)";

    // 1. Top Feature Importances
    const feats = data.top_features || [];
    const featCtx = document.getElementById("featureChart");
    if (featCtx && feats.length > 0) {
        if (featureChartInstance) featureChartInstance.destroy();
        featureChartInstance = new Chart(featCtx, {
            type: "bar",
            data: {
                labels: feats.map(f => f.feature),
                datasets: [{
                    label: "Importance (%)",
                    data: feats.map(f => f.importance),
                    backgroundColor: "rgba(47, 133, 90, 0.8)",
                    borderRadius: 6
                }]
            },
            options: {
                indexAxis: "y",
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { ticks: { color: textColor }, grid: { color: gridColor } },
                    y: { ticks: { color: textColor }, grid: { display: false } }
                }
            }
        });
    }

    // 2. High Uncertainty Crops Chart (MAE)
    const uncert = data.high_uncertainty_crops || [];
    const uncertCtx = document.getElementById("uncertaintyChart");
    if (uncertCtx && uncert.length > 0) {
        if (uncertaintyChartInstance) uncertaintyChartInstance.destroy();
        uncertaintyChartInstance = new Chart(uncertCtx, {
            type: "bar",
            data: {
                labels: uncert.map(u => u.crop),
                datasets: [{
                    label: "MAE (kg/ha)",
                    data: uncert.map(u => u.mae),
                    backgroundColor: "rgba(220, 38, 38, 0.72)",
                    borderColor: "#dc2626",
                    borderWidth: 1,
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { ticks: { color: textColor, maxRotation: 30 }, grid: { display: false } },
                    y: { ticks: { color: textColor }, grid: { color: gridColor } }
                }
            }
        });
    }
}

function exitEditMode() {
    editingId = null;
    submitBtn.innerText = "Predict Yield";
    if (cancelEditBtn) cancelEditBtn.classList.add("hidden");
}

function startEdit(item) {
    editingId = item.id;
    cropSelect.value = item.crop;
    yearInput.value = item.year;
    areaInput.value = item.crop_area_harvested;
    submitBtn.innerText = `Update Prediction #${item.id}`;
    if (cancelEditBtn) cancelEditBtn.classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
}

// --- CREATE or UPDATE Prediction ---
form.addEventListener("submit", async function(event) {
    event.preventDefault();

    const crop = cropSelect.value;
    const year = parseInt(yearInput.value, 10);
    const area = parseFloat(areaInput.value);

    if (!crop || !year || !area || area <= 0) {
        showResult("Please enter valid details.", "error");
        return;
    }

    const payload = {
        year: year,
        crop: crop,
        crop_area_harvested: area,
        fertilizer__nutrient_nitrogen_n_total__agricultural_use: parseFloat(nitrogenInput.value) || 0,
        fertilizer__nutrient_phosphate_p2o5_total__agricultural_use: parseFloat(phosphateInput.value) || 0,
        fertilizer__nutrient_potash_k2o_total__agricultural_use: parseFloat(potashInput.value) || 0,
        pesticide__pesticides_total__use_per_value_of_agricultural_production: parseFloat(pesticideInput.value) || 0,
        land__agricultural_land__area: parseFloat(agriLandInput.value) || 0,
        land__arable_land__area: parseFloat(arableLandInput.value) || 0
    };

    const isUpdating = editingId !== null;
    const url = isUpdating ? `${API_BASE}/history/${editingId}` : `${API_BASE}/predict`;
    const method = isUpdating ? "PUT" : "POST";

    submitBtn.disabled = true;
    submitBtn.innerText = isUpdating ? "Updating..." : "Predicting...";
    showResult(isUpdating ? "Updating prediction..." : "Predicting yield... please wait.", "info");

    try {
        const response = await fetch(url, {
            method: method,
            headers: authHeaders(true),
            body: JSON.stringify(payload)
        });

        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.detail || "Request failed");
        }

        const totalTonnesNum = data.estimated_total_production_tonnes
            ? Number(data.estimated_total_production_tonnes)
            : (data.predicted_yield * data.crop_area_harvested) / 1000;
        const quintalsPerHa = (Number(data.predicted_yield) / 100).toFixed(2);
        const totalQuintals = (totalTonnesNum * 10).toLocaleString(undefined, { maximumFractionDigits: 1 });

        const actionLabel = isUpdating ? "Updated in your Farm Logbook" : "Saved to your Farm Logbook";
        const ciHtml = data.uncertainty
            ? `<div class="ci-box"><strong>Expected Range:</strong> ${Number(data.uncertainty.lower_95).toLocaleString()} – ${Number(data.uncertainty.upper_95).toLocaleString()} kg/ha (&plusmn;${Number(data.uncertainty.margin_95).toLocaleString()} kg/ha seasonal buffer)</div>`
            : "";

        showResult(`
            <div class="result-title">${isUpdating ? "Updated Harvest Forecast" : "Your Harvest Forecast"}</div>
            <div class="result-details">
                <div><strong>Crop:</strong> ${data.crop} (${data.year})</div>
                <div><strong>Field Area:</strong> ${Number(data.crop_area_harvested).toLocaleString()} hectares</div>
                <div class="predicted-value">Expected Yield: <span>${Number(data.predicted_yield).toFixed(2)} kg/ha</span> (${quintalsPerHa} quintals/ha)</div>
                <div style="margin-top: 6px;"><strong>Total Expected Harvest:</strong> ${totalTonnesNum.toLocaleString(undefined, { maximumFractionDigits: 2 })} tonnes (${totalQuintals} quintals)</div>
                ${ciHtml}
            </div>
            ${data.id ? `<div class="db-saved-notice">✓ ${actionLabel} (Record #${data.id})</div>` : ""}
        `, "success");

        exitEditMode();
        loadHistory();
    } catch (error) {
        console.error(error);
        showResult(
            `Unable to connect to the prediction backend (${error.message}). Please ensure the service is running.`,
            "error"
        );
    } finally {
        submitBtn.disabled = false;
        if (editingId === null) {
            submitBtn.innerText = "Predict Yield";
        }
    }
});

// --- READ History + Update KPIs & Charts ---
async function loadHistory() {
    if (!historyBody) return;
    try {
        const response = await fetch(`${API_BASE}/history?limit=25`, {
            headers: authHeaders()
        });
        if (!response.ok) throw new Error("Failed to load history");
        const data = await response.json();
        const items = data.history || [];
        latestHistory = items;

        if (kpiTotal) kpiTotal.textContent = items.length;
        renderHistoryCharts(items);
        renderHistoryTable(items);
    } catch (err) {
        console.warn("Could not load history:", err);
        renderHistoryCharts([]);
        historyBody.innerHTML = `<tr><td colspan="7" class="empty-state">Unable to load database history.</td></tr>`;
    }
}

function renderHistoryTable(items) {
    if (!historyBody) return;
    const searchEl = document.getElementById("historySearch");
    const query = searchEl ? searchEl.value.trim().toLowerCase() : "";
    const filtered = query
        ? items.filter(r =>
            String(r.crop).toLowerCase().includes(query) ||
            String(r.year).includes(query)
        )
        : items;

    if (filtered.length === 0) {
        historyBody.innerHTML = `<tr><td colspan="7" class="empty-state">${query ? "No matching records found." : "No predictions recorded yet. Submit a prediction above!"}</td></tr>`;
        return;
    }

    historyBody.innerHTML = "";
    filtered.forEach(item => {
        const tonnes = item.estimated_total_production_tonnes != null
            ? Number(item.estimated_total_production_tonnes).toLocaleString(undefined, { maximumFractionDigits: 2 })
            : ((item.predicted_yield * item.crop_area_harvested) / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 });

        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td>${item.timestamp || "-"}</td>
            <td><strong>${item.crop}</strong></td>
            <td>${item.year}</td>
            <td>${Number(item.crop_area_harvested).toLocaleString()}</td>
            <td class="yield-badge">${Number(item.predicted_yield).toFixed(2)}</td>
            <td>${tonnes}</td>
            <td class="row-actions">
                <button type="button" class="action-btn edit-btn">✏️ Edit</button>
                <button type="button" class="action-btn delete-btn">🗑️ Delete</button>
            </td>
        `;
        tr.querySelector(".edit-btn").addEventListener("click", () => startEdit(item));
        tr.querySelector(".delete-btn").addEventListener("click", () => deleteRecord(item.id));
        historyBody.appendChild(tr);
    });
}

function renderHistoryCharts(items) {
    if (typeof Chart === "undefined") return;

    const isDark = document.body.classList.contains("dark-theme");
    const textColor = isDark ? "#cbd5e1" : "#475569";
    const gridColor = isDark ? "rgba(148, 163, 184, 0.15)" : "rgba(148, 163, 184, 0.25)";

    const cropMap = {};
    items.forEach(item => {
        if (!cropMap[item.crop]) cropMap[item.crop] = [];
        cropMap[item.crop].push(Number(item.predicted_yield));
    });

    const cropLabels = Object.keys(cropMap).length > 0
        ? Object.keys(cropMap).slice(0, 8)
        : ["Rice (Sample)", "Wheat (Sample)", "Maize (Sample)"];
    const cropValues = Object.keys(cropMap).length > 0
        ? cropLabels.map(c => cropMap[c].reduce((a, b) => a + b, 0) / cropMap[c].length)
        : [3543.28, 3301.54, 2678.10];

    const cropCtx = document.getElementById("cropChart");
    if (cropCtx) {
        if (cropChartInstance) cropChartInstance.destroy();
        cropChartInstance = new Chart(cropCtx, {
            type: "bar",
            data: {
                labels: cropLabels,
                datasets: [{
                    label: "Yield (kg/ha)",
                    data: cropValues,
                    backgroundColor: "rgba(47, 133, 90, 0.75)",
                    borderColor: "#2f855a",
                    borderWidth: 1,
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { ticks: { color: textColor }, grid: { display: false } },
                    y: { ticks: { color: textColor }, grid: { color: gridColor } }
                }
            }
        });
    }

    const reversed = [...items].reverse().slice(-10);
    const trendLabels = reversed.length > 0
        ? reversed.map(r => `${r.crop} (${r.year})`)
        : ["No data yet"];
    const trendValues = reversed.length > 0
        ? reversed.map(r => Number(r.predicted_yield))
        : [0];

    const trendCtx = document.getElementById("trendChart");
    if (trendCtx) {
        if (trendChartInstance) trendChartInstance.destroy();
        trendChartInstance = new Chart(trendCtx, {
            type: "line",
            data: {
                labels: trendLabels,
                datasets: [{
                    label: "Predicted Yield (kg/ha)",
                    data: trendValues,
                    borderColor: "#0284c7",
                    backgroundColor: "rgba(2, 132, 199, 0.15)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { ticks: { color: textColor, maxRotation: 25 }, grid: { display: false } },
                    y: { ticks: { color: textColor }, grid: { color: gridColor } }
                }
            }
        });
    }
}

// --- Export History to CSV ---
function exportHistoryToCSV() {
    if (!latestHistory || latestHistory.length === 0) {
        showResult("No prediction history available to export.", "info");
        return;
    }
    const headers = [
        "ID", "Timestamp", "Crop", "Year", "Area_Harvested_ha",
        "Predicted_Yield_kg_per_ha", "Estimated_Total_Production_tonnes"
    ];
    const rows = latestHistory.map(item => [
        item.id,
        `"${item.timestamp || ""}"`,
        `"${String(item.crop).replace(/"/g, '""')}"`,
        item.year,
        item.crop_area_harvested,
        item.predicted_yield,
        item.estimated_total_production_tonnes ?? ""
    ]);

    const csvContent = [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "agricultural_yield_history.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

// --- DELETE Single & Clear All ---
async function deleteRecord(id) {
    try {
        const response = await fetch(`${API_BASE}/history/${id}`, {
            method: "DELETE",
            headers: authHeaders()
        });
        if (!response.ok) throw new Error("Delete failed");
        if (editingId === id) exitEditMode();
        loadHistory();
    } catch (err) {
        console.error(err);
        showResult(`Failed to delete record #${id}.`, "error");
    }
}

async function clearAllHistory() {
    if (!confirm("Delete all stored predictions from your farm logbook?")) return;
    try {
        const response = await fetch(`${API_BASE}/history`, {
            method: "DELETE",
            headers: authHeaders()
        });
        if (!response.ok) throw new Error("Clear failed");
        exitEditMode();
        loadHistory();
    } catch (err) {
        console.error(err);
        showResult("Failed to clear database history.", "error");
    }
}

function showResult(html, type) {
    resultBox.className = `result-box ${type}`;
    resultBox.innerHTML = html;
    resultBox.classList.remove("hidden");
}

if (cancelEditBtn) cancelEditBtn.addEventListener("click", exitEditMode);
if (refreshHistoryBtn) refreshHistoryBtn.addEventListener("click", loadHistory);
if (clearHistoryBtn) clearHistoryBtn.addEventListener("click", clearAllHistory);
if (exportCsvBtn) exportCsvBtn.addEventListener("click", exportHistoryToCSV);

const historySearch = document.getElementById("historySearch");
if (historySearch) {
    historySearch.addEventListener("input", () => renderHistoryTable(latestHistory));
}

// --- Farmer Login / Register Gate ---
const authHeaderArea = document.getElementById("authHeaderArea");
const authModal = document.getElementById("authModal");
const tabSignIn = document.getElementById("tabSignIn");
const tabRegister = document.getElementById("tabRegister");
const authNameGroup = document.getElementById("authNameGroup");
const authName = document.getElementById("authName");
const authIdentifier = document.getElementById("authIdentifier");
const authPassword = document.getElementById("authPassword");
const authError = document.getElementById("authError");
const authSubmitBtn = document.getElementById("authSubmitBtn");
const authForm = document.getElementById("authForm");

let authMode = "login";

function setAuthMode(mode) {
    authMode = mode;
    const isReg = mode === "register";
    if (tabSignIn) tabSignIn.classList.toggle("active", !isReg);
    if (tabRegister) tabRegister.classList.toggle("active", isReg);
    if (authNameGroup) authNameGroup.classList.toggle("hidden", !isReg);
    if (authName) authName.required = isReg;
    if (authSubmitBtn) authSubmitBtn.textContent = isReg ? "Create Account" : "Sign In";
    if (authError) authError.classList.add("hidden");
}

function updateAuthGate() {
    const isSignedIn = Boolean(currentUser && authToken);
    if (authModal) {
        authModal.classList.toggle("hidden", isSignedIn);
    }
    if (authHeaderArea) {
        if (isSignedIn) {
            authHeaderArea.innerHTML = `
                <span class="user-pill">
                    <span>${currentUser.name}</span>
                    <button type="button" id="logoutBtn" class="logout-link">Sign Out</button>
                </span>
            `;
            document.getElementById("logoutBtn").addEventListener("click", handleLogout);
        } else {
            authHeaderArea.innerHTML = "";
        }
    }
}

function saveSession(token, user) {
    authToken = token;
    currentUser = user;
    localStorage.setItem("kisan_token", token);
    localStorage.setItem("kisan_user", JSON.stringify(user));
    updateAuthGate();
    loadCrops();
    loadHistory();
    loadAnalytics();
}

async function handleLogout() {
    try {
        await fetch(`${API_BASE}/auth/logout`, { method: "POST", headers: authHeaders() });
    } catch (e) {}
    authToken = null;
    currentUser = null;
    localStorage.removeItem("kisan_token");
    localStorage.removeItem("kisan_user");
    if (authForm) authForm.reset();
    updateAuthGate();
}

async function submitAuth(identifier, password, name = "") {
    if (authError) authError.classList.add("hidden");
    const endpoint = authMode === "register" ? "/auth/register" : "/auth/login";
    const body = authMode === "register"
        ? { name, identifier, password }
        : { identifier, password };

    const res = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) {
        throw new Error(data.detail || "Authentication failed");
    }
    saveSession(data.token, data.user);
}

if (tabSignIn) tabSignIn.addEventListener("click", () => setAuthMode("login"));
if (tabRegister) tabRegister.addEventListener("click", () => setAuthMode("register"));

if (authForm) {
    authForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
            await submitAuth(authIdentifier.value, authPassword.value, authName.value);
        } catch (err) {
            if (authError) {
                authError.textContent = err.message;
                authError.classList.remove("hidden");
            }
        }
    });
}

// Initialize
updateAuthGate();
if (authToken && currentUser) {
    loadCrops();
    loadHistory();
    loadAnalytics();
}

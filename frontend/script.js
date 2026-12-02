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
        updateCropSuitabilityHint();
    } catch (err) {
        console.warn("Could not load crops dynamically from backend, using default list:", err);
        cropSelect.innerHTML = `
            <option value="">Choose a crop</option>
            <option value="Rice" selected>Rice</option>
            <option value="Wheat">Wheat</option>
            <option value="Maize (corn)">Maize (corn)</option>
        `;
        updateCropSuitabilityHint();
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
            <button type="button" class="btn-outline print-btn" onclick="window.print()">Print / Save PDF Report</button>
        `, "success");

        showToast(isUpdating ? "Forecast updated in your logbook." : "Forecast saved to your logbook.");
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
    showToast("Farm logbook exported as CSV.");
}

// --- In-App Toast & Confirmation Modal ---
function showToast(message, type = "success") {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.remove();
    }, 3200);
}

function showConfirmDialog(title, message) {
    return new Promise((resolve) => {
        const modal = document.getElementById("confirmModal");
        const titleEl = document.getElementById("confirmTitle");
        const msgEl = document.getElementById("confirmMessage");
        const cancelBtn = document.getElementById("confirmCancelBtn");
        const okBtn = document.getElementById("confirmOkBtn");

        if (!modal || !cancelBtn || !okBtn) {
            resolve(window.confirm(message));
            return;
        }

        if (titleEl) titleEl.textContent = title;
        if (msgEl) msgEl.textContent = message;
        modal.classList.remove("hidden");

        function cleanup(result) {
            modal.classList.add("hidden");
            cancelBtn.removeEventListener("click", onCancel);
            okBtn.removeEventListener("click", onOk);
            resolve(result);
        }

        function onCancel() { cleanup(false); }
        function onOk() { cleanup(true); }

        cancelBtn.addEventListener("click", onCancel);
        okBtn.addEventListener("click", onOk);
    });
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
        showToast(`Record #${id} deleted.`);
        loadHistory();
    } catch (err) {
        console.error(err);
        showToast(`Failed to delete record #${id}.`, "error");
    }
}

async function clearAllHistory() {
    const confirmed = await showConfirmDialog(
        "Clear Farm Logbook",
        "Are you sure you want to delete all saved crop forecasts from your logbook?"
    );
    if (!confirmed) return;
    try {
        const response = await fetch(`${API_BASE}/history`, {
            method: "DELETE",
            headers: authHeaders()
        });
        if (!response.ok) throw new Error("Clear failed");
        exitEditMode();
        showToast("All records cleared from your logbook.");
        loadHistory();
    } catch (err) {
        console.error(err);
        showToast("Failed to clear database history.", "error");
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
    const authTitleEl = document.getElementById("authTitle");
    if (authTitleEl) authTitleEl.textContent = isReg ? "Create Farmer Account" : "Welcome Back";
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

// --- Season & Weather Suitability Guide ---
const CROP_SUITABILITY_DB = [
    { crop: "Rice", season: "Kharif", period: "June – October (Monsoon)", weather: "Hot & Humid (20°C – 35°C)", rainfall: "High (100 – 200 cm)", soil: "Clayey / Alluvial Loam" },
    { crop: "Wheat", season: "Rabi", period: "November – April (Winter)", weather: "Cool & Dry (10°C – 25°C)", rainfall: "Moderate (50 – 75 cm)", soil: "Well-drained Loam" },
    { crop: "Maize (corn)", season: "Kharif", period: "June – September", weather: "Warm & Sunny (21°C – 27°C)", rainfall: "Moderate (50 – 100 cm)", soil: "Alluvial / Red Loam" },
    { crop: "Barley", season: "Rabi", period: "October – March", weather: "Cool & Dry (12°C – 22°C)", rainfall: "Low–Moderate (40 – 60 cm)", soil: "Sandy Loam" },
    { crop: "Sorghum", season: "Kharif", period: "June – October", weather: "Warm & Semi-Arid (25°C – 32°C)", rainfall: "Low–Moderate (40 – 75 cm)", soil: "Black / Clay Loam" },
    { crop: "Millet", season: "Kharif", period: "June – September", weather: "Hot & Dry (25°C – 35°C)", rainfall: "Low (35 – 50 cm)", soil: "Sandy / Light Loam" },
    { crop: "Chick peas, dry", season: "Rabi", period: "October – March", weather: "Cool & Mild (15°C – 25°C)", rainfall: "Low (40 – 60 cm)", soil: "Sandy to Clay Loam" },
    { crop: "Lentils, dry", season: "Rabi", period: "October – March", weather: "Cool & Dry (15°C – 24°C)", rainfall: "Low (35 – 50 cm)", soil: "Light Loam" },
    { crop: "Pigeon peas, dry", season: "Kharif", period: "June – December", weather: "Warm & Moist (20°C – 30°C)", rainfall: "Moderate (60 – 100 cm)", soil: "Well-drained Loam" },
    { crop: "Soya beans", season: "Kharif", period: "June – October", weather: "Warm & Humid (22°C – 30°C)", rainfall: "Moderate (60 – 90 cm)", soil: "Fertile Loamy Soil" },
    { crop: "Groundnuts, excluding shelled", season: "Kharif", period: "June – October", weather: "Warm & Sunny (25°C – 30°C)", rainfall: "Moderate (50 – 75 cm)", soil: "Sandy Loam" },
    { crop: "Sesame seed", season: "Kharif", period: "June – September", weather: "Warm & Dry (25°C – 35°C)", rainfall: "Low–Moderate (40 – 65 cm)", soil: "Light Sandy Loam" },
    { crop: "Sunflower seed", season: "Zaid", period: "February – May", weather: "Warm & Bright Sun (20°C – 30°C)", rainfall: "Low–Moderate (40 – 60 cm)", soil: "Deep Loam" },
    { crop: "Rape or colza seed", season: "Rabi", period: "October – February", weather: "Cool & Clear (10°C – 25°C)", rainfall: "Low (30 – 50 cm)", soil: "Sandy Loam" },
    { crop: "Seed cotton, unginned", season: "Kharif", period: "May – November", weather: "Hot & Sunny (21°C – 35°C)", rainfall: "Moderate (55 – 100 cm)", soil: "Black Cotton Soil" },
    { crop: "Sugar cane", season: "Perennial", period: "Year-Round (10 – 14 Months)", weather: "Hot & Humid (21°C – 32°C)", rainfall: "High (100 – 150 cm)", soil: "Deep Rich Loam" },
    { crop: "Potatoes", season: "Rabi", period: "October – February", weather: "Cool & Frost-Free (15°C – 22°C)", rainfall: "Moderate (50 – 75 cm)", soil: "Loose Sandy Loam" },
    { crop: "Tomatoes", season: "Rabi", period: "September – February", weather: "Mild & Dry (18°C – 27°C)", rainfall: "Moderate (60 – 80 cm)", soil: "Well-drained Loam" },
    { crop: "Onions and shallots, dry (excluding dehydrated)", season: "Rabi", period: "November – March", weather: "Mild Cool to Warm (13°C – 28°C)", rainfall: "Low–Moderate (40 – 60 cm)", soil: "Friable Loam" },
    { crop: "Watermelons", season: "Zaid", period: "February – June (Summer)", weather: "Hot & Dry (24°C – 35°C)", rainfall: "Low (30 – 50 cm)", soil: "Riverbed / Sandy Loam" },
    { crop: "Cucumbers and gherkins", season: "Zaid", period: "February – May (Summer)", weather: "Warm & Sunny (20°C – 32°C)", rainfall: "Moderate (50 – 75 cm)", soil: "Sandy Loam" },
    { crop: "Okra", season: "Zaid", period: "February – June / Kharif", weather: "Warm & Humid (22°C – 35°C)", rainfall: "Moderate (60 – 100 cm)", soil: "Well-drained Loam" },
    { crop: "Bananas", season: "Perennial", period: "Year-Round", weather: "Warm Tropical (20°C – 35°C)", rainfall: "High (120 – 200 cm)", soil: "Rich Alluvial Loam" },
    { crop: "Mangoes, guavas and mangosteens", season: "Perennial", period: "Fruiting: March – July", weather: "Tropical & Subtropical (24°C – 32°C)", rainfall: "Moderate (75 – 150 cm)", soil: "Deep Alluvial Soil" },
    { crop: "Apples", season: "Perennial", period: "Harvest: August – October", weather: "Temperate Cool (7°C – 21°C)", rainfall: "Moderate (100 – 125 cm)", soil: "Hilly Loamy Soil" },
    { crop: "Tea leaves", season: "Perennial", period: "Year-Round (March – Nov Flush)", weather: "Cool, Misty & Humid (18°C – 28°C)", rainfall: "Very High (150 – 250 cm)", soil: "Acidic Hill Slopes" },
    { crop: "Coffee, green", season: "Perennial", period: "Harvest: Nov – Feb", weather: "Mild Shade & Humid (15°C – 25°C)", rainfall: "High (150 – 200 cm)", soil: "Rich Forest Loam" }
];

function getSuitability(cropName) {
    const exact = CROP_SUITABILITY_DB.find(item => item.crop.toLowerCase() === String(cropName).toLowerCase());
    if (exact) return exact;

    const lower = String(cropName).toLowerCase();
    if (lower.includes("melon") || lower.includes("pumpkin") || lower.includes("gourd")) {
        return { crop: cropName, season: "Zaid", period: "March – June (Summer)", weather: "Warm & Sunny (24°C – 34°C)", rainfall: "Low–Moderate", soil: "Sandy Loam" };
    }
    if (lower.includes("apple") || lower.includes("pear") || lower.includes("plum") || lower.includes("cherri") || lower.includes("apricot") || lower.includes("peach")) {
        return { crop: cropName, season: "Perennial", period: "Summer – Autumn Harvest", weather: "Cool Temperate (10°C – 24°C)", rainfall: "Moderate (80 – 120 cm)", soil: "Well-drained Hill Loam" };
    }
    if (lower.includes("peas") || lower.includes("cabbage") || lower.includes("carrot") || lower.includes("lettuce") || lower.includes("cauliflower") || lower.includes("garlic")) {
        return { crop: cropName, season: "Rabi", period: "October – March (Winter)", weather: "Cool & Mild (12°C – 24°C)", rainfall: "Moderate", soil: "Fertile Loam" };
    }
    return { crop: cropName, season: "Kharif", period: "June – October (or Regional Season)", weather: "Warm & Moderate (20°C – 32°C)", rainfall: "Moderate (60 – 110 cm)", soil: "Well-drained Loam" };
}

function updateCropSuitabilityHint() {
    const hintEl = document.getElementById("cropSuitabilityHint");
    if (!hintEl || !cropSelect) return;
    const cropName = cropSelect.value;
    if (!cropName) {
        hintEl.classList.add("hidden");
        return;
    }
    const info = getSuitability(cropName);
    hintEl.innerHTML = `
        <strong>Best Time:</strong> ${info.season} (${info.period})<br>
        <strong>Suitable Weather:</strong> ${info.weather} &middot; <strong>Rainfall:</strong> ${info.rainfall} &middot; <strong>Soil:</strong> ${info.soil}
    `;
    hintEl.classList.remove("hidden");
}

function renderSeasonGuide() {
    const grid = document.getElementById("seasonCardsGrid");
    if (!grid) return;
    const seasonFilter = document.getElementById("seasonFilter")?.value || "all";
    const query = (document.getElementById("seasonSearch")?.value || "").trim().toLowerCase();

    const filtered = CROP_SUITABILITY_DB.filter(item => {
        const matchesSeason = seasonFilter === "all" || item.season === seasonFilter;
        const matchesQuery = !query ||
            item.crop.toLowerCase().includes(query) ||
            item.weather.toLowerCase().includes(query) ||
            item.period.toLowerCase().includes(query) ||
            item.soil.toLowerCase().includes(query);
        return matchesSeason && matchesQuery;
    });

    if (filtered.length === 0) {
        grid.innerHTML = `<p class="empty-cell" style="grid-column: 1 / -1;">No matching crops found for this season or weather filter.</p>`;
        return;
    }

    grid.innerHTML = filtered.map(item => `
        <div class="season-card">
            <div class="season-card-head">
                <h3>${item.crop}</h3>
                <span class="season-badge">${item.season}</span>
            </div>
            <div class="season-meta"><strong>Time Period:</strong> ${item.period}</div>
            <div class="season-meta"><strong>Weather:</strong> ${item.weather}</div>
            <div class="season-meta"><strong>Rainfall:</strong> ${item.rainfall}</div>
            <div class="season-meta"><strong>Soil:</strong> ${item.soil}</div>
        </div>
    `).join("");
}

if (cropSelect) {
    cropSelect.addEventListener("change", updateCropSuitabilityHint);
}
const seasonFilterEl = document.getElementById("seasonFilter");
const seasonSearchEl = document.getElementById("seasonSearch");
if (seasonFilterEl) seasonFilterEl.addEventListener("change", renderSeasonGuide);
if (seasonSearchEl) seasonSearchEl.addEventListener("input", renderSeasonGuide);

// Initialize
renderSeasonGuide();
updateAuthGate();
if (authToken && currentUser) {
    loadCrops();
    loadHistory();
    loadAnalytics();
}

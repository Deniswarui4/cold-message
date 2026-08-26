/*
|--------------------------------------------------------------------------
| POPUP — settings & stats
|--------------------------------------------------------------------------
|
| Shares chrome.storage.local keys with the content script:
|   cm_settings  -> same shape as ColdMsgCore.DEFAULT_SETTINGS
|   cm_leads_ext -> lead history from Maps
|
*/

const $ = id => document.getElementById(id);


function storageGet(key, fallback) {

    return new Promise(resolve => {
        chrome.storage.local.get([key], result => {
            resolve(result && result[key] !== undefined ? result[key] : fallback);
        });
    });

}


function storageSet(key, value) {

    return new Promise(resolve => {
        chrome.storage.local.set({ [key]: value }, resolve);
    });

}


async function loadSettings() {

    const saved = await storageGet("cm_settings", {});

    const settings = Object.assign(
        {},
        ColdMsgCore.DEFAULT_SETTINGS,
        saved || {}
    );

    $("price").value = settings.price;
    $("currency").value = settings.currency;
    $("tone").value = settings.tone;
    $("senderName").value = settings.senderName;

}


async function saveSettings() {

    await storageSet("cm_settings", {
        price: $("price").value.trim() || "1500",
        currency: $("currency").value,
        tone: $("tone").value,
        senderName: $("senderName").value.trim()
    });

    $("status").textContent = "Saved \u2713";

    setTimeout(() => {
        $("status").textContent = "";
    }, 1500);

}


async function loadStats() {

    const leads =
        (await storageGet("cm_leads_ext", [])) || [];

    $("leadCount").textContent = leads.length;

}


async function clearLeads() {

    if (!confirm("Delete all leads saved from Google Maps?")) {
        return;
    }

    await storageSet("cm_leads_ext", []);
    loadStats();

}


$("saveBtn").addEventListener("click", saveSettings);
$("clearBtn").addEventListener("click", clearLeads);

loadSettings();
loadStats();

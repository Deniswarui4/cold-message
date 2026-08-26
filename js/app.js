/*
|--------------------------------------------------------------------------
| APP WIRING
|--------------------------------------------------------------------------
|
| Depends on: ColdMsgCore (js/core.js), ColdMsgStore (js/store.js)
|
*/

(() => {

    const $ = id => document.getElementById(id);

    let currentLead = null;      // lead object built on generate
    let currentMessage = "";     // editable textarea content


    /*
    |--------------------------------------------------------------------------
    | INIT SELECTS FROM CORE
    |--------------------------------------------------------------------------
    */

    function populateSelects() {

        $("type").innerHTML =
            ColdMsgCore.BUSINESS_TYPES
                .map(t =>
                    `<option value="${t.value}">${t.label}</option>`
                )
                .join("");


        $("website").innerHTML =
            ColdMsgCore.WEBSITE_OPTIONS
                .map(o =>
                    `<option value="${o.value}">${o.label}</option>`
                )
                .join("");

    }


    /*
    |--------------------------------------------------------------------------
    | SETTINGS <-> FORM
    |--------------------------------------------------------------------------
    */

    function loadSettings() {

        const s = ColdMsgStore.getSettings();

        $("price").value = s.price;
        $("currency").value = s.currency;
        $("tone").value = s.tone;
        $("senderName").value = s.senderName;

    }


    function readSettings() {

        const settings = ColdMsgStore.saveSettings({
            price: $("price").value.trim() || "1500",
            currency: $("currency").value,
            tone: $("tone").value,
            senderName: $("senderName").value.trim()
        });

        return settings;

    }


    /*
    |--------------------------------------------------------------------------
    | REMEMBER LAST INPUTS
    |--------------------------------------------------------------------------
    */

    function restoreInputs() {

        const saved = ColdMsgStore.getInputs();

        if (!saved) {
            return;
        }

        for (const [key, value] of Object.entries(saved)) {

            const el = $(key);

            if (el && value !== "" && value != null) {
                el.value = value;
            }

        }

    }


    function persistInputs() {

        const ids = [
            "business", "phone", "location",
            "type", "reviews", "website"
        ];

        const data = {};

        for (const id of ids) {
            data[id] = $(id).value;
        }

        ColdMsgStore.saveInputs(data);

    }


    /*
    |--------------------------------------------------------------------------
    | INLINE ERRORS
    |--------------------------------------------------------------------------
    */

    function setError(fieldId, message) {

        const input = $(fieldId);
        const errorEl = document.querySelector(
            `[data-error-for="${fieldId}"]`
        );

        if (!errorEl) {
            return;
        }

        errorEl.textContent = message || "";

        if (input) {
            input.classList.toggle(
                "invalid",
                Boolean(message)
            );
        }

    }


    function clearErrors() {
        ["business", "phone"].forEach(id => setError(id, ""));
    }


    /*
    |--------------------------------------------------------------------------
    | COLLECT FORM DATA
    |--------------------------------------------------------------------------
    */

    function collectData() {
        return {
            business: $("business").value.trim(),
            phone: $("phone").value.trim(),
            location: $("location").value.trim(),
            type: $("type").value,
            reviews: $("reviews").value.trim(),
            website: $("website").value
        };
    }


    /*
    |--------------------------------------------------------------------------
    | GENERATE
    |--------------------------------------------------------------------------
    */

    function generate() {

        clearErrors();

        const data = collectData();
        let valid = true;


        if (!data.business) {
            setError("business", "Please enter the business name.");
            valid = false;
        }


        const phoneCheck =
            ColdMsgCore.validatePhone(data.phone);

        if (!phoneCheck.ok) {
            setError("phone", phoneCheck.error);
            valid = false;
        }


        if (!valid) {
            $("result").classList.add("hidden");
            return;
        }


        persistInputs();


        currentLead = {
            business: data.business,
            phone: phoneCheck.cleaned,
            phoneDisplay: ColdMsgCore.formatPhoneDisplay(phoneCheck.cleaned),
            location: data.location,
            type: data.type,
            reviews: data.reviews,
            website: data.website,
            source: "web",
            date: new Date().toISOString()
        };


        regenerateMessage();

        $("result").classList.remove("hidden");

        checkDuplicate();

    }


    function regenerateMessage() {

        if (!currentLead) {
            return;
        }

        const settings = readSettings();

        currentMessage = ColdMsgCore.buildMessage(
            currentLead,
            settings
        );

        $("message").value = currentMessage;

        updateWhatsAppLink();

    }


    /*
    |--------------------------------------------------------------------------
    | DUPLICATE WARNING
    |--------------------------------------------------------------------------
    */

    function checkDuplicate() {

        const warning = $("dupeWarning");

        if (!currentLead) {
            warning.classList.add("hidden");
            return;
        }

        const existing =
            ColdMsgStore.findLeadByPhone(currentLead.phone);

        if (!existing) {
            warning.classList.add("hidden");
            return;
        }


        const when = new Date(existing.date).toLocaleDateString();

        warning.textContent =
            `⚠️ You already messaged this number for ` +
            `"${existing.business}" on ${when}.`;

        warning.classList.remove("hidden");

    }


    /*
    |--------------------------------------------------------------------------
    | WHATSAPP LINK (device aware, desktop/mobile fallback)
    |--------------------------------------------------------------------------
    */

    function getDevice() {

        const ua =
            navigator.userAgent ||
            navigator.vendor ||
            window.opera;

        if (/iPad|iPhone|iPod/.test(ua) && !window.MSStream) {
            return "ios";
        }

        if (/android/i.test(ua)) {
            return "android";
        }

        if (/Windows/i.test(ua)) {
            return "windows";
        }

        if (/Macintosh|Mac OS X/i.test(ua)) {
            return "mac";
        }

        return "other";

    }


    function isMobileDevice(device) {
        return device === "ios" || device === "android";
    }


    function updateWhatsAppLink() {

        if (!currentLead) {
            return;
        }

        // Always use the universal wa.me link — it works everywhere,
        // opens WhatsApp Desktop if installed, web otherwise.
        $("whatsapp").href =
            ColdMsgCore.waLink(
                currentLead.phone,
                currentMessage
            );

        $("whatsapp").target = "_blank";

    }


    function handleWhatsAppClick(event) {

        if (!currentLead) {
            event.preventDefault();
            return;
        }


        // Keep the textarea's live edits in the link.
        currentMessage = $("message").value;
        updateWhatsAppLink();


        recordLead("sent");


        const device = getDevice();
        const status = $("status");


        if (isMobileDevice(device)) {

            status.textContent =
                "Opening WhatsApp… if nothing happens, tap Copy instead.";


            /*
            | Mobile app deep-link first, wa.me as fallback if the
            | page is still visible after 2.5s.
            */

            event.preventDefault();

            const appURL =
                "whatsapp://send?phone=" +
                currentLead.phone +
                "&text=" +
                encodeURIComponent(currentMessage);


            window.location.href = appURL;

            setTimeout(() => {

                if (document.visibilityState === "visible") {
                    window.open($("whatsapp").href, "_blank");
                }

            }, 2500);

            return;

        }


        status.textContent =
            "Opening WhatsApp — press Enter to send once loaded.";

    }


    /*
    |--------------------------------------------------------------------------
    | LEAD HISTORY
    |--------------------------------------------------------------------------
    */

    function recordLead(status) {

        if (!currentLead) {
            return;
        }


        const { duplicate } = ColdMsgStore.addLead(
            Object.assign({}, currentLead, {
                message: $("message").value,
                status,
                source: "web"
            })
        );


        // If this number was messaged before, update that older entry's
        // status too so history reflects the latest action.
        if (duplicate && duplicate.id) {
            ColdMsgStore.updateLead(duplicate.id, { status });
        }


        renderHistory();
        checkDuplicate();

    }


    function renderHistory() {

        const leads = ColdMsgStore.getLeads();
        const list = $("historyList");

        $("leadCount").textContent = leads.length;

        $("emptyHistory").classList.toggle(
            "hidden",
            leads.length > 0
        );

        list.innerHTML = leads.map(lead => {

            const when =
                new Date(lead.date)
                    .toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short"
                    });

            return (
`<li class="lead-item" data-id="${lead.id}">
    <div class="lead-info">
        <div class="lead-name"></div>
        <div class="lead-meta"></div>
    </div>
    <span class="badge ${lead.status}">${lead.status}</span>
    ${lead.source === "maps" ? '<span class="badge maps">Maps</span>' : ""}
    <button class="lead-delete" title="Remove" aria-label="Remove lead">✕</button>
</li>`
            );

        }).join("");


        // Fill text content separately to avoid HTML injection
        // through scraped business names.

        const items = list.querySelectorAll(".lead-item");

        items.forEach(item => {

            const lead = leads.find(
                l => l.id === item.dataset.id
            );

            if (!lead) {
                return;
            }

            item.querySelector(".lead-name").textContent =
                lead.business;

            item.querySelector(".lead-meta").textContent =
                `${lead.phoneDisplay} · ${when}`;

        });

    }


    function onDeleteClick(event) {

        const btn = event.target.closest(".lead-delete");

        if (!btn) {
            return;
        }

        const item = btn.closest(".lead-item");

        if (!item) {
            return;
        }

        ColdMsgStore.removeLead(item.dataset.id);

        renderHistory();
        checkDuplicate();

    }


    function exportCsv() {

        const csv = ColdMsgStore.toCsv();

        const blob = new Blob([csv], {
            type: "text/csv;charset=utf-8"
        });


        const url = URL.createObjectURL(blob);

        const a = document.createElement("a");

        a.href = url;
        a.download =
            "cold-message-leads-" +
            new Date().toISOString().slice(0, 10) +
            ".csv";

        document.body.appendChild(a);
        a.click();
        a.remove();

        setTimeout(() => URL.revokeObjectURL(url), 1000);

        $("status").textContent = "CSV exported.";

    }


    function clearHistory() {

        if (!confirm("Delete all saved leads? This cannot be undone.")) {
            return;
        }

        ColdMsgStore.clearLeads();
        renderHistory();
        checkDuplicate();

    }


    /*
    |--------------------------------------------------------------------------
    | COPY
    |--------------------------------------------------------------------------
    */

    async function copyMessage() {

        if (!currentMessage && !$("message").value) {
            return;
        }


        try {

            await navigator.clipboard.writeText(
                $("message").value
            );

            const btn = $("copyBtn");
            btn.textContent = "Copied ✓";

            setTimeout(() => {
                btn.textContent = "📋 Copy Message";
            }, 1500);


            recordLead("copied");

        } catch (error) {
            $("status").textContent =
                "Could not copy — select the text manually.";
        }

    }


    /*
    |--------------------------------------------------------------------------
    | EVENTS
    |--------------------------------------------------------------------------
    */

    function bindEvents() {

        $("generateBtn").addEventListener("click", generate);

        $("regenerateBtn").addEventListener("click", () => {
            readSettings();
            regenerateMessage();
            $("status").textContent = "";
        });


        $("whatsapp").addEventListener(
            "click",
            handleWhatsAppClick
        );

        $("copyBtn").addEventListener("click", copyMessage);

        $("historyList").addEventListener(
            "click",
            onDeleteClick
        );

        $("exportCsvBtn").addEventListener("click", exportCsv);
        $("clearHistoryBtn").addEventListener("click", clearHistory);


        // Live-sync edits into the WhatsApp link.
        $("message").addEventListener("input", () => {
            currentMessage = $("message").value;
            updateWhatsAppLink();
        });

    }


    /*
    |--------------------------------------------------------------------------
    | BOOT
    |--------------------------------------------------------------------------
    */

    populateSelects();
    loadSettings();
    restoreInputs();
    bindEvents();
    renderHistory();

})();

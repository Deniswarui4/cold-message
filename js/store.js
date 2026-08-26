/*
|--------------------------------------------------------------------------
| ColdMsgStore
|--------------------------------------------------------------------------
|
| Web-tool storage layer (localStorage).
| The extension uses chrome.storage instead (see extension/content.js).
|
*/

const ColdMsgStore = (() => {

    const KEYS = {
        settings: "cm_settings",
        leads: "cm_leads",
        inputs: "cm_inputs"
    };


    function read(key, fallback) {

        try {

            const raw =
                localStorage
                    .getItem(key);

            if (!raw) {
                return fallback;
            }

            return JSON.parse(raw);

        } catch (error) {
            return fallback;
        }

    }


    function write(key, value) {

        try {
            localStorage.setItem(
                key,
                JSON.stringify(value)
            );

            return true;

        } catch (error) {
            return false;
        }

    }


    /*
    |--------------------------------------------------------------------------
    | SETTINGS
    |--------------------------------------------------------------------------
    */

    function getSettings() {
        return Object.assign(
            {},
            ColdMsgCore.DEFAULT_SETTINGS,
            read(KEYS.settings, {})
        );
    }


    function saveSettings(settings) {

        const merged = Object.assign(
            {},
            getSettings(),
            settings || {}
        );

        write(KEYS.settings, merged);

        return merged;

    }


    /*
    |--------------------------------------------------------------------------
    | LAST INPUTS (so the form remembers what you typed)
    |--------------------------------------------------------------------------
    */

    function getInputs() {
        return read(KEYS.inputs, {});
    }


    function saveInputs(inputs) {
        write(KEYS.inputs, inputs || {});
    }


    /*
    |--------------------------------------------------------------------------
    | LEADS
    |--------------------------------------------------------------------------
    |
    | Lead shape:
    |   {
    |     id, business, phone (normalized), phoneDisplay,
    |     location, type, reviews, website,
    |     message, status ("sent"|"copied"), source ("web"|"maps"),
    |     date (ISO string)
    |   }
    |
    */

    function getLeads() {
        return read(KEYS.leads, []);
    }


    function saveLeads(leads) {
        write(KEYS.leads, leads.slice(0, 500));
    }


    function findLeadByPhone(phone) {

        const target =
            String(phone || "")
                .replace(/\D/g, "");

        if (!target) {
            return null;
        }

        const leads = getLeads();

        for (let i = 0; i < leads.length; i++) {

            if (leads[i].phone === target) {
                return leads[i];
            }

        }

        return null;

    }


    function addLead(lead) {

        const leads = getLeads();
        const existing = findLeadByPhone(lead.phone);

        const record = Object.assign(
            {
                id: "lead_" + Date.now() + "_" +
                    Math.random().toString(36).slice(2, 8),
                business: "",
                phone: "",
                phoneDisplay: "",
                location: "",
                type: "businesses",
                reviews: "",
                website: "none",
                message: "",
                status: "sent",
                source: "web",
                date: new Date().toISOString()
            },
            lead
        );

        leads.unshift(record);
        saveLeads(leads);

        return { lead: record, duplicate: existing || null };

    }


    function updateLead(id, patch) {

        const leads = getLeads();
        const index =
            leads.findIndex(l => l.id === id);

        if (index === -1) {
            return false;
        }

        leads[index] =
            Object.assign(leads[index], patch);

        saveLeads(leads);

        return true;

    }


    function removeLead(id) {

        const leads =
            getLeads().filter(l => l.id !== id);

        saveLeads(leads);

    }


    function clearLeads() {
        write(KEYS.leads, []);
    }


    /*
    |--------------------------------------------------------------------------
    | CSV EXPORT
    |--------------------------------------------------------------------------
    */

    function toCsv() {

        const headers = [
            "date",
            "business",
            "phone",
            "location",
            "type",
            "reviews",
            "website",
            "status",
            "source"
        ];

        const rows = getLeads().map(lead =>
            headers.map(field => {

                let value = lead[field];

                if (field === "date") {
                    value = value ? new Date(value).toLocaleString() : "";
                }

                value = String(value == null ? "" : value);

                // Escape quotes and wrap cells.
                return '"' + value.replace(/"/g, '""') + '"';

            }).join(",")
        );

        return headers.join(",") + "\n" + rows.join("\n");

    }


    /*
    |--------------------------------------------------------------------------
    | EXPORTS
    |--------------------------------------------------------------------------
    */

    return {
        KEYS,
        getSettings,
        saveSettings,
        getInputs,
        saveInputs,
        getLeads,
        addLead,
        updateLead,
        removeLead,
        clearLeads,
        findLeadByPhone,
        toCsv
    };

})();

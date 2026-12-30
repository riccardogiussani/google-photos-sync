"use strict";

function createTransferReport(total, verify) {
    const counts = {saved:0, existing:0, matched:0, unmatched:0, conflict:0, excluded:0, failed:0};
    const issues = [];
    let remaining = total;
    let stopReason = "";

    function record(row, answer) {
        if (stopReason || !remaining) throw new Error("Coda già chiusa.");
        const outcome = answer?.outcome;
        const success = verify ? outcome === "unmatched" || (outcome === "matched" &&
            row.candidates.some(file => file.name === answer.match))
            : outcome === "saved" || outcome === "existing";
        const recoverable = ["conflict","excluded","failed"].includes(outcome);
        remaining--;
        if (answer?.ok === true && success) {
            if (outcome === "unmatched" && row.candidates.some(file =>
                file.name.toLowerCase() === row.name.toLowerCase())) {
                counts.conflict++;
                issues.push({name:row.name, reason:"Omonimo locale con SHA-256 diverso"});
            } else counts[outcome]++;
            return true;
        }
        const reason = answer?.text || "Risposta dell’estensione non valida.";
        if (answer?.ok === false && recoverable) counts[outcome]++;
        else {
            counts.failed++;
            stopReason = reason;
        }
        issues.push({name:row.name, reason});
        return false;
    }

    function stop(reason) {
        stopReason = reason || "Operazione interrotta.";
    }

    function summary() {
        const result = verify
            ? "Corrispondenze: " + counts.matched + " · Senza corrispondenza: " + counts.unmatched
            : "Salvate: " + counts.saved + " · Già presenti: " + counts.existing;
        return [stopReason ? "Coda interrotta" : "Coda terminata",
            "Elaborate: " + (total-remaining) + "/" + total, result,
            "Conflitti: " + counts.conflict, "Escluse: " + counts.excluded,
            "Errori: " + counts.failed, "Non elaborate: " + remaining, stopReason].filter(Boolean).join(" · ");
    }
    return {record, stop, summary, issues, counts, get stopped() {return !!stopReason;},
        get remaining() {return remaining;}};
}

if (typeof module !== "undefined") module.exports = createTransferReport;

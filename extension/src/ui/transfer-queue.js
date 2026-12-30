"use strict";

function createTransferReport(total, verify, text = it => it) {
    const counts = {saved:0, existing:0, matched:0, unmatched:0, conflict:0, excluded:0, failed:0};
    const issues = [];
    let remaining = total;
    let stopReason = "";

    function record(row, answer) {
        if (stopReason || !remaining) throw new Error(text("Coda già chiusa.", "The queue is closed."));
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
        const reason = answer?.text || text("Risposta dell’estensione non valida.", "Invalid extension response.");
        if (answer?.ok === false && recoverable) counts[outcome]++;
        else {
            counts.failed++;
            stopReason = reason;
        }
        issues.push({name:row.name, reason});
        return false;
    }

    function stop(reason) {
        stopReason = reason || text("Operazione interrotta.", "Operation stopped.");
    }

    function summary() {
        const result = verify
            ? text("Corrispondenze: ", "Matches: ") + counts.matched + text(" · Senza corrispondenza: ", " · Unmatched: ") + counts.unmatched
            : text("Salvate: ", "Saved: ") + counts.saved + text(" · Già presenti: ", " · Already present: ") + counts.existing;
        return [stopReason ? text("Coda interrotta", "Queue stopped") : text("Coda terminata", "Queue complete"),
            text("Elaborate: ", "Processed: ") + (total-remaining) + "/" + total, result,
            text("Conflitti: ", "Conflicts: ") + counts.conflict, text("Escluse: ", "Excluded: ") + counts.excluded,
            text("Errori: ", "Errors: ") + counts.failed, text("Non elaborate: ", "Unprocessed: ") + remaining, stopReason].filter(Boolean).join(" · ");
    }
    return {record, stop, summary, issues, counts, get stopped() {return !!stopReason;},
        get remaining() {return remaining;}};
}

if (typeof module !== "undefined") module.exports = createTransferReport;

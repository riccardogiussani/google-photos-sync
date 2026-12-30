"use strict";

const uiLanguage = /^it(?:-|$)/i.test(
    (globalThis.browser ?? globalThis.chrome)?.i18n?.getUILanguage() || "en"
) ? "it" : "en";

function ui(it, en) {
    return uiLanguage === "it" ? it : en;
}

function localizeDocument() {
    document.documentElement.lang = uiLanguage;
    for (const element of document.querySelectorAll("[data-en]")) {
        element.textContent = ui(element.textContent, element.dataset.en);
    }
    for (const element of document.querySelectorAll("[data-label-en]")) {
        const label = ui(element.getAttribute("aria-label"), element.dataset.labelEn);
        element.setAttribute("aria-label", label);
        if (element.hasAttribute("title")) element.title = label;
    }
}

const localizedDetails = {
    "Presente":"Present", "Mancante":"Missing", "Da verificare":"Needs review",
    "SHA-256 verificato":"SHA-256 verified",
    "Omonimo locale":"Local file with the same name",
    "Omonimo locale con SHA-256 diverso":"Local file with the same name has a different SHA-256",
    "Stesso nome e dimensione":"Same filename and size",
    "In attesa del nome originale":"Waiting for the original filename",
    "Dimensione remota sconosciuta":"Unknown remote file size",
    "Possibile foto rinominata":"Possible renamed photo",
    "Più elementi remoti con lo stesso nome":"Multiple remote items have the same filename",
    "Nome già associato a un altro elemento":"Filename already linked to another item",
    "Foto rinominata · SHA-256 della ricevuta verificato":"Renamed photo · SHA-256 verified against the receipt",
    "File della ricevuta modificato o non più disponibile":"File from the receipt changed or is no longer available",
    "Configurare Pictures con l'ingranaggio":"Choose a destination folder in Settings",
    "Configurazione cambiata: riprovare":"The destination settings changed. Try again.",
    "Cartella configurata cambiata":"The configured folder changed",
    "Cartella anno non accessibile o reindirizzata":"The year folder is inaccessible or redirected",
    "Cartella album non accessibile o reindirizzata":"The album folder is inaccessible or redirected",
    "Nome album o file non valido":"Invalid album name or filename",
    "Destinazione album non valida":"Invalid album destination",
    "Inserire un percorso assoluto":"Enter an absolute path",
    "Selezionare una cartella esistente":"Choose an existing folder",
    "Archivio ZIP incompleto":"Incomplete ZIP archive",
    "Sessione Google Foto non disponibile.":"Google Photos session unavailable.",
    "Pagina album cambiata.":"The album page changed.",
    "Google Foto non ha avviato l’esportazione ZIP.":"Google Photos did not start the ZIP export.",
    "Risposta di esportazione non associata all’album.":"The export response does not match the album.",
    "Esportazione ZIP non riuscita.":"ZIP export failed.",
    "Google Foto ha restituito più archivi o nessun archivio.":"Google Photos returned multiple archives or none.",
    "Richiesta metadati non riuscita.":"Metadata request failed.",
    "Endpoint Google Foto non valido.":"Invalid Google Photos endpoint.",
    "Riapri l’anteprima dall’account Google Foto dell’album.":"Reopen the preview from the album's Google Photos account.",
    "Conteggi discordanti negli elenchi":"Conflicting counts in the album lists",
    "Più elementi del previsto":"More items than expected",
    "Pagina finale non rilevata":"Final page not detected",
    "Conteggio atteso sconosciuto":"Expected item count unknown"
};

function uiDetail(text) {
    if (typeof text !== "string") return "";
    if (uiLanguage === "it") return text;
    if (Object.hasOwn(localizedDetails, text)) return localizedDetails[text];
    return text.replace(/^Metadati: HTTP /, "Metadata: HTTP ")
        .replace(/^File locale in conflitto:/, "Conflicting local file:")
        .replace(/^File inatteso nello ZIP dei mancanti:/, "Unexpected file in the ZIP of missing items:")
        .replace(/^Pubblicazione della cartella album /, "Publishing album folder ")
        .replace(/^Pubblicazione di /, "Publishing ")
        .replace(/^Estrazione di /, "Extracting ")
        .replace(/^Righe non valide: /, "Invalid rows: ")
        .replace(/^Elementi non rilevati: /, "Items not found: ");
}

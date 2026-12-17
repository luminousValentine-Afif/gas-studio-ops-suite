/**
 * @fileoverview Google Apps Script Web App entry point for StudioOps Sprint Plan Board.
 */

/**
 * Serves the Sprint Plan Board web UI.
 * @returns {GoogleAppsScript.HTML.HtmlOutput}
 */
function doGet() {
  return HtmlService
    .createTemplateFromFile('ui/Index')
    .evaluate()
    .setTitle(SPB_CONFIG.APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Server-side partial template include helper for HtmlService.
 * @param {string} filename
 * @returns {string}
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

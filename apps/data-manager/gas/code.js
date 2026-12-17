/**
 * @fileoverview Google Apps Script Web App entry point for StudioOps Data Manager.
 */

/**
 * Serves the Data Manager web UI, optionally deep-linking via ?project=CODE.
 * @param {GoogleAppsScript.Events.DoGet} e
 * @returns {GoogleAppsScript.HTML.HtmlOutput}
 */
function doGet(e) {
  const template = HtmlService.createTemplateFromFile('ui/Index');
  const wanted = String((e && e.parameter && e.parameter.project) || '').trim().toUpperCase();
  template.initialProject = SO_PROJECT_ID_PATTERN.test(wanted) ? wanted : '';

  return template
    .evaluate()
    .setTitle(DM_APP_CONFIG.APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Server-side partial template include helper for HtmlService.
 * @param {string} filename
 * @returns {string}
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

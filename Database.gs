/**
 * ============================================================================
 * 5. DATABASE & HELPERS
 * ============================================================================
 */

function loadContextFromSheet(userId) {
  const sheet = getSheet(CONFIG.SHEET_NAMES.MEMORY);
  const data = sheet.getDataRange().getValues();
  let history = [];
  
  for (let i = data.length - 1; i >= 1; i--) {
    if (data[i][1] === userId) {
      history.unshift({ "role": data[i][2], "parts": [{ "text": data[i][3] }] });
    }
    if (history.length >= CONFIG.MAX_CONTEXT_MSG) break;
  }
  return history;
}

function storeContextToSheet(userId, userMsg, aiMsg) {
  const sheet = getSheet(CONFIG.SHEET_NAMES.MEMORY);
  const time = new Date();
  sheet.appendRow([time, userId, "user", userMsg]);
  sheet.appendRow([time, userId, "model", aiMsg]);
  if (sheet.getLastRow() > 1000) sheet.deleteRows(2, 200); // Auto cleanup
}

function saveSummary(summaryText, tags) {
  const sheet = getSheet(CONFIG.SHEET_NAMES.SUMMARIES);
  sheet.appendRow([Utilities.getUuid(), summaryText, tags, new Date()]);
}

function getRecentSummaries() {
  const sheet = getSheet(CONFIG.SHEET_NAMES.SUMMARIES);
  if (sheet.getLastRow() <= 1) return "No prior summaries.";
  const startRow = Math.max(2, sheet.getLastRow() - 4);
  const data = sheet.getRange(startRow, 2, sheet.getLastRow() - startRow + 1, 1).getValues();
  return data.flat().join(" | ");
}

function logTransaction(user, input, output, tasks) {
  const sheet = getSheet(CONFIG.SHEET_NAMES.LOGS);
  sheet.appendRow([new Date(), user, input, output, tasks]);
}

function logError(error) {
  try {
    const sheet = getSheet(CONFIG.SHEET_NAMES.LOGS);
    sheet.appendRow([new Date(), "SYSTEM_ERROR", "", "", error.toString()]);
  } catch(e) { Logger.log(e); }
}

function getSheet(name) {
  const id = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
  if(!id) throw new Error("SPREADSHEET_ID missing in Script Properties.");
  return SpreadsheetApp.openById(id).getSheetByName(name) || SpreadsheetApp.openById(id).insertSheet(name);
}
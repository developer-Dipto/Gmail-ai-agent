 /** 1. ENTRY POINT & WEBHOOK HANDLER (SMART LOGIC)
 * ============================================================================*
 **/

function doPost(e) {
  // 1. Security Check
  if (!authenticateRequest(e)) {
    return ContentService.createTextOutput(JSON.stringify({ error: "Unauthorized" })).setMimeType(ContentService.MimeType.JSON);
  }

  // 2. Concurrency Lock
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000); 
  } catch (e) {
    return ContentService.createTextOutput(JSON.stringify({ error: "Server busy." })).setMimeType(ContentService.MimeType.JSON);
  }

  try {
    const postData = JSON.parse(e.postData.contents);
    
    // Normalize User Input
    let userPrompt = "";
    let userId = "default_user";

    if (postData.object === 'page') { // Messenger
      const entry = postData.entry[0];
      const messaging = entry.messaging[0];
      userId = messaging.sender.id;
      userPrompt = messaging.message.text;
    } else { // Direct API
      userPrompt = postData.prompt;
      userId = postData.userId || "admin";
    }

    if (!userPrompt) throw new Error("No prompt found.");

    // 3. Load Context & Database
    const context = loadContextFromSheet(userId);
    const contacts = getAllContacts(); 
    const summaries = getRecentSummaries();

    // 4. STEP 1: PLAN (AI decides which tool to use)
    const aiResponse = callGeminiPlan(userPrompt, context, contacts, summaries);

    let finalReply = aiResponse.ResponseToUser; // Default reply
    let executedTasks = [];
    let executionErrors = [];
    let toolOutputText = "";

    // 5. EXECUTE TASKS
    if (aiResponse.Tasks && Array.isArray(aiResponse.Tasks) && aiResponse.Tasks.length > 0) {
      const taskResults = executeTasks(aiResponse.Tasks);
      executedTasks = taskResults.success;
      executionErrors = taskResults.errors;

      // Prepare data for the 2nd pass
      if (executedTasks.length > 0) {
        toolOutputText = executedTasks.join("\n");
      }
    }

    // 6. STEP 2: SYNTHESIZE (AI updates reply based on actual results)
    if (toolOutputText) {
      // If we have real data from tools, generate a new answer
      finalReply = generateNaturalResponse(userPrompt, toolOutputText, aiResponse.ResponseToUser);
    }

    // 7. Update Memory & Logs
    storeContextToSheet(userId, userPrompt, finalReply);
    
    if (aiResponse.noteMemory) {
      saveSummary(aiResponse.noteMemory, "AI_Note");
    }

    logTransaction(userId, userPrompt, finalReply, JSON.stringify(executedTasks));

    // 8. Return Result
    return ContentService.createTextOutput(JSON.stringify({
      reply: finalReply,
      executed: executedTasks,
      errors: executionErrors
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    logError(error);
    return ContentService.createTextOutput(JSON.stringify({ 
      error: "Internal Error", 
      details: error.toString() 
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function authenticateRequest(e) {
  if (e.parameter.key === CONFIG.API_SECRET) return true;
  try {
    const data = JSON.parse(e.postData.contents);
    if (data.object === 'page') return true; 
    if (data.auth === CONFIG.API_SECRET) return true;
  } catch(err) {}
  return false;
}

function setupProductionDatabase() {
  const id = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
  if (!id || !PropertiesService.getScriptProperties().getProperty("GEMINI_API_KEY")) {
    Logger.log("❌ ERROR: Set 'SPREADSHEET_ID' and 'GEMINI_API_KEY' in Script Properties first!");
    return;
  }
  const ss = SpreadsheetApp.openById(id);
  const schemas = {
    [CONFIG.SHEET_NAMES.CONTACTS]: ["ID", "Name", "Email", "About", "CreatedAt", "UpdatedAt"],
    [CONFIG.SHEET_NAMES.SUMMARIES]: ["ID", "Summary", "Tags", "CreatedAt"],
    [CONFIG.SHEET_NAMES.LOGS]: ["Timestamp", "UserID", "Input", "Response", "Tasks"],
    [CONFIG.SHEET_NAMES.MEMORY]: ["Timestamp", "UserID", "Role", "Message"]
  };
  Object.keys(schemas).forEach(sheetName => {
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) sheet = ss.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, schemas[sheetName].length).setValues([schemas[sheetName]]).setFontWeight("bold");
    sheet.setFrozenRows(1);
  });
  Logger.log("✅ Setup Complete.");
}
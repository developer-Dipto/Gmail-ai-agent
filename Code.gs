/**
 * ============================================================================
 * AI GMAIL ASSISTANT - PRODUCTION CONFIGURATION (FULL SMART VERSION)
 * ============================================================================
 */
const CONFIG = {
  MODEL_NAME: "gemini-2.5-flash", // Fast & Efficient model
  MAX_CONTEXT_MSG: 15,            // Conversation history depth
  API_SECRET: "01828567716", // CHANGE THIS PASSWORD!
  SHEET_NAMES: {
    CONTACTS: "Contacts",
    SUMMARIES: "Summaries",
    LOGS: "SystemLogs",
    MEMORY: "ChatMemory"
  }
};

/**
 * ============================================================================
 * 1. ENTRY POINT & WEBHOOK HANDLER (SMART LOGIC)
 * ============================================================================
 */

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

/**
 * ============================================================================
 * 2. AI LOGIC (DOUBLE PASS SYSTEM)
 * ============================================================================
 */

// PASS 1: The Planner (Decides what to do)
function callGeminiPlan(userPrompt, history, contacts, summaries) {
  const API_KEY = PropertiesService.getScriptProperties().getProperty("GEMINI_API_KEY");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${CONFIG.MODEL_NAME}:generateContent?key=${API_KEY}`;

  const contactMap = contacts.map(c => `- ${c.Name} <${c.Email}> [Tone: ${c.About}]`).join("\n");

  const systemPrompt = `
  You are an Intelligent Gmail Assistant.
  
  **AVAILABLE TOOLS:**
  - sendEmail(body, email, fileIdOrNull): fileId is Drive ID or null.
  - readRecentEmails(limit): Checks inbox.
  - getEmailsFrom(senderEmail): Searches specific sender.
  - searchDriveFiles(keyword): Returns file names and IDs.
  - saveContact(name, email, aboutInfo)
  - updateContact(name, newEmail)
  - deleteContact(name)

  **CONTEXT:**
  [Contacts]: ${contactMap}
  [Memories]: ${summaries}

  **INSTRUCTION:**
  Analyze the user's request. If you need to fetch data (check email, search file), call the appropriate tool.
  Return JSON ONLY.

  **JSON SCHEMA:**
  {
    "ResponseToUser": "A placeholder message like 'Let me check that for you...'",
    "Tasks": [ { "function": "functionName", "args": ["arg1", "arg2"] } ],
    "noteMemory": "Any important info to remember or null"
  }
  `;

  const payload = {
    "contents": [
      { "role": "user", "parts": [{ "text": systemPrompt }] },
      ...history,
      { "role": "user", "parts": [{ "text": `User Command: ${userPrompt}` }] }
    ],
    "generationConfig": { "temperature": 0.4, "responseMimeType": "application/json" }
  };

  try {
    const response = UrlFetchApp.fetch(url, {
      'method': 'post',
      'contentType': 'application/json',
      'payload': JSON.stringify(payload),
      'muteHttpExceptions': true
    });
    
    const rawText = JSON.parse(response.getContentText()).candidates[0].content.parts[0].text;
    const jsonMatch = rawText.match(/\{[\s\S]*\}/); // Extract JSON safely
    if (!jsonMatch) throw new Error("Invalid AI JSON");
    return JSON.parse(jsonMatch[0]);

  } catch (e) {
    Logger.log("Gemini Plan Error: " + e.toString());
    return { "ResponseToUser": "Connection error.", "Tasks": [], "noteMemory": null };
  }
}

// PASS 2: The Synthesizer (Makes the answer natural using real data)
function generateNaturalResponse(userQuery, toolOutput, originalThought) {
  const API_KEY = PropertiesService.getScriptProperties().getProperty("GEMINI_API_KEY");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${CONFIG.MODEL_NAME}:generateContent?key=${API_KEY}`;

  const prompt = `
  You are a helpful Assistant.
  
  **SCENARIO:**
  1. User asked: "${userQuery}"
  2. You ran some tools and got this RAW DATA:
  """
  ${toolOutput}
  """

  **YOUR JOB:**
  - Ignore any previous placeholder messages.
  - Answer the user's question clearly using the RAW DATA.
  - If the data contains emails or files, list them neatly.
  - If no data was found, say so politely.
  - Do NOT mention "JSON", "Function", or "Backend". Just talk like a human.
  - If the tool action was an action (like sending email), confirm it was done.

  Answer in the language the user is speaking (English or Bengali).
  `;

  const payload = {
    "contents": [{ "role": "user", "parts": [{ "text": prompt }] }],
    "generationConfig": { "temperature": 0.7 }
  };

  try {
    const response = UrlFetchApp.fetch(url, {
      'method': 'post',
      'contentType': 'application/json',
      'payload': JSON.stringify(payload),
      'muteHttpExceptions': true
    });
    const json = JSON.parse(response.getContentText());
    return json.candidates[0].content.parts[0].text;
  } catch (e) {
    return originalThought + "\n\n[Data Found]:\n" + toolOutput; // Fallback
  }
}

/**
 * ============================================================================
 * 3. TASK EXECUTION ENGINE
 * ============================================================================
 */

function executeTasks(taskArray) {
  const allowedFunctions = {
    "sendEmail": sendEmail,
    "readRecentEmails": readRecentEmails,
    "getEmailsFrom": getEmailsFrom,
    "searchDriveFiles": searchDriveFiles,
    "saveContact": saveContact,
    "updateContact": updateContact,
    "deleteContact": deleteContact
  };

  let success = [];
  let errors = [];

  taskArray.forEach(task => {
    try {
      if (!allowedFunctions[task.function]) throw new Error("Function not authorized");
      
      Logger.log(`Executing: ${task.function}`);
      const result = allowedFunctions[task.function].apply(null, task.args);
      
      // Store clean result for AI to read
      success.push(result);
      
    } catch (e) {
      errors.push(`Error in ${task.function}: ${e.message}`);
    }
  });

  return { success, errors };
}

/**
 * ============================================================================
 * 4. BACKEND FUNCTIONS (TOOLS)
 * ============================================================================
 */

function sendEmail(body, recipient, fileId) {
  const emailRegex = /([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/;
  const match = recipient.match(emailRegex);
  if (!match) return "Failed: Invalid email.";
  const finalEmail = match[1];

  const options = {};
  if (fileId && fileId !== "null") {
    try {
      const file = DriveApp.getFileById(fileId);
      options.attachments = [file.getBlob()];
    } catch (e) { return "Email sent but attachment failed (Invalid ID)."; }
  }

  GmailApp.sendEmail(finalEmail, "Assistant Notification", body, options);
  return `✅ Email successfully sent to ${finalEmail}`;
}

function readRecentEmails(limit) {
  const safeLimit = Math.min(parseInt(limit) || 5, 10);
  const threads = GmailApp.getInboxThreads(0, safeLimit);
  if (threads.length === 0) return "Inbox is empty.";
  
  return threads.map(t => {
    const msg = t.getMessages()[0];
    return `[Time: ${msg.getDate().toLocaleTimeString()}] From: ${msg.getFrom()} | Subj: ${msg.getSubject()}`;
  }).join("\n");
}

function getEmailsFrom(sender) {
  const threads = GmailApp.search(`from:${sender}`, 0, 5);
  if (threads.length === 0) return `No emails found from ${sender}.`;
  return threads.map(t => {
    const msg = t.getMessages()[0]; // Get the first message of the thread
    return `Subject: "${msg.getSubject()}" (Date: ${msg.getDate().toDateString()}, Content Preview: ${msg.getPlainBody().substring(0, 50)}...)`;
  }).join("\n");
}

function searchDriveFiles(keyword) {
  try {
    const cleanKeyword = keyword.replace(/'/g, "\\'");
    const files = DriveApp.searchFiles(`title contains '${cleanKeyword}' and trashed = false`);
    let results = [];
    while (files.hasNext()) {
      let f = files.next();
      results.push(`- File: "${f.getName()}" (ID: ${f.getId()}) (Type: ${f.getMimeType()})`);
      if (results.length >= 5) break;
    }
    return results.length ? results.join("\n") : "No matching files found in Drive.";
  } catch (e) {
    return `Drive Error: ${e.message}`;
  }
}

// --- Contact Functions ---

function saveContact(name, email, about) {
  const sheet = getSheet(CONFIG.SHEET_NAMES.CONTACTS);
  sheet.appendRow([Utilities.getUuid(), name, email, about, new Date(), new Date()]);
  return `Saved contact: ${name}`;
}

function updateContact(name, newEmail) {
  const sheet = getSheet(CONFIG.SHEET_NAMES.CONTACTS);
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][1].toLowerCase().includes(name.toLowerCase())) {
      sheet.getRange(i + 1, 3).setValue(newEmail);
      return `Updated ${name}'s email.`;
    }
  }
  return `Contact ${name} not found.`;
}

function deleteContact(name) {
  const sheet = getSheet(CONFIG.SHEET_NAMES.CONTACTS);
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][1].toLowerCase().includes(name.toLowerCase())) {
      sheet.deleteRow(i + 1);
      return `Deleted contact: ${name}`;
    }
  }
  return `Contact not found.`;
}

function getAllContacts() {
  const sheet = getSheet(CONFIG.SHEET_NAMES.CONTACTS);
  if (sheet.getLastRow() <= 1) return [];
  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  return data.map(row => ({ Name: row[1], Email: row[2], About: row[3] }));
}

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

/**
 * ============================================================================
 * 6. INSTALLER (Run Once)
 * ============================================================================
 */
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
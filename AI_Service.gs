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
  - saveEmailAttachments(searchQuery, folderName): searchQuery represents criteria like 'from:example.com' or 'subject:example'. folderName is optional.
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
  - Do NOT use any astriks like *** else use friendly emojis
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
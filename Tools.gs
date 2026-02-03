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
/**
 * ============================================================================
 * FEATURE: SAVE ATTACHMENTS BY SENDER/SUBJECT (NO ID NEEDED)
 * ============================================================================
 */
function saveEmailAttachments(searchQuery, folderName) {
  try {
    Logger.log(`Searching for emails with query: ${searchQuery}`);
    
    // 1. সার্চ করা (সবচেয়ে নতুন মেইলটি নিবে)
    const threads = GmailApp.search(searchQuery, 0, 1);
    
    if (threads.length === 0) {
      return `No emails found matching: "${searchQuery}"`;
    }

    // 2. মেইল থেকে মেসেজ বের করা
    const messages = threads[0].getMessages();
    const lastMessage = messages[messages.length - 1]; // লেটেস্ট রিপ্লাই
    const attachments = lastMessage.getAttachments();

    if (attachments.length === 0) {
      return `Email found from "${lastMessage.getFrom()}", but it has no files attached.`;
    }

    // 3. ফোল্ডার হ্যান্ডেল করা (না থাকলে তৈরি করবে)
    let folder;
    if (folderName && folderName !== "null" && folderName.trim() !== "") {
      const folders = DriveApp.getFoldersByName(folderName);
      folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(folderName);
    } else {
      folder = DriveApp.getRootFolder(); // নাম না বললে মেইন ফোল্ডারে রাখবে
    }

    // 4. ফাইল সেভ করা
    let savedFiles = [];
    attachments.forEach(file => {
      // ডুপ্লিকেট আটকাতে নামের সাথে সময় যোগ করা হচ্ছে
      const uniqueName = `[${new Date().getTime()}] ${file.getName()}`;
      folder.createFile(file).setName(uniqueName);
      savedFiles.push(file.getName());
    });

    return `✅ Success! Found email from "${lastMessage.getFrom()}". Saved ${savedFiles.length} file(s) (${savedFiles.join(", ")}) to Drive folder: "${folder.getName()}".`;

  } catch (e) {
    return `Error saving attachments: ${e.toString()}`;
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
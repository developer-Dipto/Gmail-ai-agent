/**
 * ============================================================================
 * 3. TASK EXECUTION ENGINE
 * ============================================================================
 */

function executeTasks(taskArray) {
  const allowedFunctions = {
    "saveEmailAttachments": saveEmailAttachments,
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

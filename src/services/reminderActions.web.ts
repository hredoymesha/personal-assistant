// index.ts loads this before the app, so a notification button that opens the app is heard while it is still starting.
import './reminders';

// Notification buttons need no background task in a browser.
export const REMINDER_ACTION_TASK = 'reminder-action';

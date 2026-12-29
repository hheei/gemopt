function isSupportedUrl(url) {
  return (
    typeof url === 'string' &&
    (url.startsWith('https://gemini.google.com/') || url.startsWith('https://notebook.google.com/'))
  );
}

function updateBadge(tabId, enabled, count) {
  if (!tabId) return;
  const text = !enabled ? 'OFF' : count > 0 ? String(count) : 'ON';
  const color = !enabled ? '#5f6368' : count > 0 ? '#1a73e8' : '#188038';
  chrome.action.setBadgeText({ tabId, text });
  chrome.action.setBadgeBackgroundColor({ tabId, color });
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'BADGE' && sender.tab && sender.tab.id) {
    updateBadge(sender.tab.id, msg.enabled, msg.foldedCount);
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !isSupportedUrl(tab.url)) {
    return;
  }

  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE' });
    if (res) {
      updateBadge(tab.id, res.enabled, res.foldedCount);
    }
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['stream-boost.js'],
      world: 'MAIN',
    });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'STATUS' });
      if (res) {
        updateBadge(tab.id, res.enabled, res.foldedCount);
      }
    } catch {
      updateBadge(tab.id, true, 0);
    }
  }
});

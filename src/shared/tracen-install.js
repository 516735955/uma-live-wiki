export const androidVersion = '1.0.2';
export const androidVersionCode = 3;
export const androidDownload = `/downloads/Tracen-${androidVersion}.apk`;
export const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export function mobileBrowser() {
  return appleMobile || /Android|Mobile/.test(navigator.userAgent) ||
    matchMedia('(pointer:coarse) and (max-width:1024px)').matches;
}

// The campaign ends after New Year's Day in Shanghai. The download button remains available.
export function claimInstallNotice(now = Date.now()) {
  if (now >= Date.parse('2027-01-02T00:00:00+08:00')) return false;
  const key = 'tracen.install.2027';
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, 'seen');
    return true;
  } catch {
    // Avoid recurring prompts when the browser disallows persistent storage.
    return false;
  }
}

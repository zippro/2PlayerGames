export const metadata = {
  title: 'Privacy Policy — Arrow Sort Out',
  description: 'Privacy Policy for Arrow Sort Out game by Narcade',
};

export default function PrivacyPage() {
  return (
    <div style={{
      maxWidth: 700, margin: '0 auto', padding: '40px 20px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      color: '#1a1a2e', lineHeight: 1.7, fontSize: 15,
    }}>
      <h1 style={{ fontSize: 28, fontWeight: 900, marginBottom: 8 }}>Privacy Policy</h1>
      <p style={{ color: '#999', fontSize: 13, marginBottom: 32 }}>Last updated: June 19, 2026</p>

      <p>
        Arrow Sort Out (&quot;the Game&quot;) is developed and operated by <strong>Narcade</strong> (&quot;we&quot;, &quot;us&quot;, or &quot;our&quot;).
        This Privacy Policy explains how we collect, use, and protect your information when you use the Game.
      </p>

      <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 32 }}>1. Information We Collect</h2>
      <p>We collect minimal information to provide and improve the Game:</p>
      <ul style={{ paddingLeft: 24 }}>
        <li><strong>Game Progress:</strong> Level completion data, scores, and settings are stored locally on your device using browser localStorage. This data never leaves your device.</li>
        <li><strong>Usage Data:</strong> We may collect anonymous usage statistics such as pages visited and game interactions to improve the user experience.</li>
        <li><strong>Device Information:</strong> Basic device and browser information (screen size, browser type) may be collected for compatibility purposes.</li>
      </ul>

      <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 32 }}>2. How We Use Your Information</h2>
      <ul style={{ paddingLeft: 24 }}>
        <li>To save and restore your game progress</li>
        <li>To remember your preferences (theme, sound settings, language)</li>
        <li>To improve game performance and fix bugs</li>
        <li>To analyze anonymous usage patterns</li>
      </ul>

      <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 32 }}>3. Data Storage</h2>
      <p>
        All game progress and settings are stored <strong>locally on your device</strong> using browser localStorage.
        We do not store personal data on our servers. Clearing your browser data will reset your game progress.
      </p>

      <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 32 }}>4. Third-Party Services</h2>
      <p>
        The Game may use third-party analytics services to collect anonymous usage data. These services have
        their own privacy policies governing the use of your information.
      </p>

      <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 32 }}>5. Children&apos;s Privacy</h2>
      <p>
        The Game is suitable for all ages. We do not knowingly collect personal information from children under 13.
        If you believe we have inadvertently collected such information, please contact us immediately.
      </p>

      <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 32 }}>6. Cookies</h2>
      <p>
        The Game uses localStorage (similar to cookies) solely to save your game progress and preferences.
        No tracking cookies are used.
      </p>

      <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 32 }}>7. Your Rights</h2>
      <p>You have the right to:</p>
      <ul style={{ paddingLeft: 24 }}>
        <li>Access your stored data (viewable in browser developer tools)</li>
        <li>Delete your data by clearing browser localStorage</li>
        <li>Opt out of sound and other features via in-game settings</li>
      </ul>

      <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 32 }}>8. Changes to This Policy</h2>
      <p>
        We may update this Privacy Policy from time to time. We will notify you of any changes by posting the
        new Privacy Policy on this page and updating the &quot;Last updated&quot; date.
      </p>

      <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 32 }}>9. Contact Us</h2>
      <p>
        If you have any questions about this Privacy Policy, please contact us at:
      </p>
      <p style={{ fontWeight: 700 }}>
        Narcade<br />
        Email: support@narcade.com
      </p>

      <div style={{ marginTop: 40, paddingTop: 20, borderTop: '1px solid #eee', color: '#999', fontSize: 12, textAlign: 'center' }}>
        © 2026 Narcade. All rights reserved.
      </div>
    </div>
  );
}

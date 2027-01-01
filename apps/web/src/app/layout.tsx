import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { MotionConfig } from 'motion/react';
import { ThemeProvider } from '@/components/shell/ThemeProvider';
import { WorkspaceProvider } from '@/components/shell/WorkspaceProvider';
import { PersistentAppShell } from '@/components/shell/AppShell';
import '@/styles/globals.css';
import { TaskCompletionProvider } from '@/components/motion/TaskCompletion';

export const metadata: Metadata = {
  title: 'Cadence — 3-Person Accountability',
  description: 'Plan daily commitments, flag blockers and review handoffs in a team of three.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg' },
};

const THEME_INIT_SCRIPT = `(function(){try{var m=localStorage.getItem('tracker_theme_mode');var t=localStorage.getItem('tracker_theme');var r='light';if(m==='dark'||m==='light'){r=m;}else if(m==='system'){r=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}else if(t==='dark'||t==='light'){r=t;}document.documentElement.setAttribute('data-theme',r);document.documentElement.style.colorScheme=r;}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>
          <MotionConfig reducedMotion="user">
            <WorkspaceProvider>
              <TaskCompletionProvider><PersistentAppShell>{children}</PersistentAppShell></TaskCompletionProvider>
            </WorkspaceProvider>
          </MotionConfig>
        </ThemeProvider>
      </body>
    </html>
  );
}

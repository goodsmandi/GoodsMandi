import { SettingsProvider } from '@/components/settings/SettingsProvider';
import SettingsShell from '@/components/settings/SettingsShell';

export const metadata = { title: 'Settings | GoodsMandi' };

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <SettingsProvider>
      <SettingsShell>{children}</SettingsShell>
    </SettingsProvider>
  );
}

import React from 'react';
import { AppShell } from '@/ui/AppShell';

export default function ShellLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AppShell>{children}</AppShell>;
}

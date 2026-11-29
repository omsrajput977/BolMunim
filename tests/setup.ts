import 'fake-indexeddb/auto';
import { loadAllLanguages } from '@/i18n';

// Unit tests render every language synchronously, so load them all up front.
await loadAllLanguages();

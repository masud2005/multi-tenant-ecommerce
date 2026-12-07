export function parseSeedDemoData(value?: string): boolean {
    const normalized = value?.trim().toLowerCase() || 'false';
    if (normalized !== 'true' && normalized !== 'false') {
        throw new Error('SEED_DEMO_DATA must be either true or false');
    }
    return normalized === 'true';
}

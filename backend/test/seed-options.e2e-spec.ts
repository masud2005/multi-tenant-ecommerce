import { parseSeedDemoData } from '../prisma/seeds/seed-options';

describe('parseSeedDemoData', () => {
    it('defaults to skipping demo data when unset or blank', () => {
        expect(parseSeedDemoData()).toBe(false);
        expect(parseSeedDemoData('  ')).toBe(false);
    });

    it('enables demo data only when explicitly true', () => {
        expect(parseSeedDemoData('true')).toBe(true);
        expect(parseSeedDemoData(' TRUE ')).toBe(true);
        expect(parseSeedDemoData('false')).toBe(false);
    });

    it('rejects invalid flag values', () => {
        expect(() => parseSeedDemoData('yes')).toThrow('SEED_DEMO_DATA must be either true or false');
    });
});

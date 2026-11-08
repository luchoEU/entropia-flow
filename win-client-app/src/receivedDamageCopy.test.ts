import { describe, expect, it } from 'bun:test';
import { hideHitCountWhileEditing } from './receivedDamageCopy';
const Mustache = require('../../chrome-extension/node_modules/mustache');

describe('received damage copy interval editing', () => {
    it('shows the hit count normally and hides it only while editing', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = '<div>other <span>hits in {{interval}} s</span><b>{{hitCount}}</b> {{#isEditingInterval}}editor{{/isEditingInterval}}</div>';
        // ============================================================================
        // ACT
        // ============================================================================
        const updated = hideHitCountWhileEditing(original);
        const normal = Mustache.render(updated, { interval: 3, hitCount: 8, isEditingInterval: false });
        const editing = Mustache.render(updated, { interval: 3, hitCount: 8, isEditingInterval: true });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(normal).toContain('hits in 3 s'); expect(normal).toContain('<b>8</b>');
        expect(editing).not.toContain('hits in'); expect(editing).not.toContain('<b>8</b>');
        expect(editing).toContain('editor'); expect(hideHitCountWhileEditing(updated)).toBe(updated);
        expect(() => hideHitCountWhileEditing('changed')).toThrow('no layout was modified');
    });
});

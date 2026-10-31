import { describeStandaloneVariableTypes } from './standaloneVariableTypes'

describe('standalone agent variable descriptions', () => {
    it('describes known shapes without including live values or dynamic object keys', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const secret = 'PrivatePlayerValue'
        const common = { avatar: secret, items: [{ name: secret, quantity: 3, value: 2, container: secret }], dynamic: { [secret]: 7 } }

        // ============================================================================
        // ACT
        // ============================================================================
        const description = describeStandaloneVariableTypes(common, {})

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(description).toContain('name: string')
        expect(description).toContain('dynamic (object)')
        expect(description).not.toContain(secret)
    })
})

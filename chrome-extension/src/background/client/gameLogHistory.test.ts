import { gameTime } from "../../common/date"
import { emptyGameLogData, GameLogData, GameLogKill } from "./gameLogData"
import GameLogHistory from "./gameLogHistory"
import GameLogParser from "./gameLogParser"

describe('formula parser', () => {
    let gameLogParser: GameLogParser
    let gameLogHistory: GameLogHistory

    beforeEach(() => {
        gameLogParser = new GameLogParser()
        gameLogHistory = new GameLogHistory()
        gameLogParser.onLines = (lines) => gameLogHistory.onLines(lines)
    })

    async function parseExpect(lines: string, expected: Partial<GameLogData>) {
        for (const line of lines.split('\n')) {
            await gameLogParser.onMessage(line)
        }
        const log = gameLogHistory.getGameLog()
        expect({ ...log, stats: { ...log.stats, lootStats: undefined }, raw: [], kills: [] }).toEqual({ ...emptyGameLogData(), ...expected })
    }

    test('notifies during a continuous stream of log messages', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers()
        const changed = jest.fn(async (_log: GameLogData) => {})
        gameLogHistory.subscribeOnChanged(changed)
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await gameLogParser.onMessage('2025-01-21 07:27:10 [System] [] Vehicle took 64.6 points of damage')
            await jest.advanceTimersByTimeAsync(75)
            await gameLogParser.onMessage('2025-01-21 07:27:10 [System] [] Vehicle took 2 points of damage')
            await jest.advanceTimersByTimeAsync(25)
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(changed).toHaveBeenCalledTimes(1)
            expect(changed.mock.calls[0][0].stats.vehicleDamage?.count).toBe(2)
        } finally { jest.useRealTimers() }
    })

    test('records a common receipt time for vehicle hits in one message', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const lines = '2025-01-21 07:27:10 [System] [] Vehicle took 4 points of damage\n2025-01-21 07:27:10 [System] [] Vehicle took 6 points of damage'
        // ============================================================================
        // ACT
        // ============================================================================
        await (gameLogParser.onMessage as any)(lines, 123456)
        const history = gameLogHistory.getGameLog().stats.vehicleDamage?.history
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(history?.map((hit: any) => hit.receivedAt)).toEqual([123456, 123456])
    })

    test('team', async () => await parseExpect(
`2024-12-23 17:08:58 [Team] [] Xrated La Tina received Shrapnel (15611)
2024-12-23 17:08:58 [System] [] You received Shrapnel x (23362) Value: 2.33 PED
2024-12-23 17:08:58 [Team] [] Lucho received Shrapnel (23362)
2024-12-23 17:08:58 [Team] [] wackadoodle received Shrapnel (1628)
2024-12-23 17:09:18 [Team] [] Lucho received Shrapnel (4212)
2024-12-23 17:09:18 [Team] [] wackadoodle received Shrapnel (314)
2024-12-23 17:09:18 [System] [] You received Shrapnel x (4212) Value: 0.4212 PED
2024-12-23 17:09:18 [System] [] You received Animal Adrenal Oil x (9) Value: 1.80 PED
2024-12-23 17:09:18 [Team] [] Xrated La Tina received Animal Adrenal Oil (6)
2024-12-23 17:09:18 [Team] [] Xrated La Tina received Shrapnel (3873)
2024-12-23 17:09:18 [Team] [] Lucho received Animal Adrenal Oil (9)`,
        {
            loot: [{
                name: 'Animal Adrenal Oil',
                quantity: 9,
                value: 1.8
            },
            {
                name: 'Shrapnel',
                quantity: 27574,
                value: 2.7512
            }],
            team: [{
                player: 'Lucho',
                name: 'Animal Adrenal Oil',
                quantity: 9
            }, {
                player: 'Xrated La Tina',
                name: 'Animal Adrenal Oil',
                quantity: 6
            }, {
                player: 'wackadoodle',
                name: 'Shrapnel',
                quantity: 1942
            }, {
                player: 'Lucho',
                name: 'Shrapnel',
                quantity: 27574
            }, {
                player: 'Xrated La Tina',
                name: 'Shrapnel',
                quantity: 19484
            }],
            stats: {
                killsStats: { total: 2, count: 2, history: [{ time: gameTime('2024-12-23 17:09:18'), value: 1 }, { time: gameTime('2024-12-23 17:08:58'), value: 1 }] }
            }
        })
    )

    test('global', async () => await parseExpect(
`2025-01-11 12:38:08 [Globals] [] Lucho MUCHO Ireton killed a creature (Merry Annihilation Daikiba 08) with a value of 57 PED!`,
        {
            global: [{
                time: gameTime('2025-01-11 12:38:08'),
                player: 'Lucho MUCHO Ireton',
                name: 'Merry Annihilation Daikiba 08',
                type: 'hunt',
                value: 57,
                isHoF: false,
                isATH: false
            }]
        })
    )

    test('hof', async () => await parseExpect(
`2025-01-11 12:38:08 [Globals] [] High Looter Elite killed a creature (Maffoid Warlord) with a value of 808 PED! A record has been added to the Hall of Fame!`,
        {
            global: [{
                time: gameTime('2025-01-11 12:38:08'),
                player: 'High Looter Elite',
                name: 'Maffoid Warlord',
                type: 'hunt',
                value: 808,
                isHoF: true,
                isATH: false
            }]
        })
    )
    
    test('kills', async () => await parseExpect(
`2025-01-12 07:47:37 [#cyrene_rangers] [Rattler Llama Simpsons] omw
2025-01-12 07:47:37 [System] [] You received Mayhem Token x (1) Value: 0.0000 PED
2025-01-12 07:47:37 [System] [] You received Shrapnel x (45745) Value: 4.57 PED`,
        {
            stats: {
                killsStats: {
                    total: 1,
                    count: 1,
                    history: [{
                        time: gameTime('2025-01-12 07:47:37'),
                        value: 1
                    }]
                }
            },
            loot: [{
                name: 'Shrapnel',
                quantity: 45745,
                value: 4.57
            }, {
                name: 'Mayhem Token',
                quantity: 1,
                value: 0
            }]
        })
    )

    test('kills seconds', async () => await parseExpect(
`2025-01-15 09:41:22 [System] [] You received Christmas Strongbox x (1) Value: 0.0000 PED
2025-01-15 09:41:23 [System] [] You received Shrapnel x (38231) Value: 3.82 PED`,
        {
            stats: {
                killsStats: {
                    total: 1,
                    count: 1,
                    history: [{
                        time: gameTime('2025-01-15 09:41:22'),
                        value: 1
                    }]
                }
            },
            loot: [{
                name: 'Shrapnel',
                quantity: 38231,
                value: 3.82
            }, {
                name: 'Christmas Strongbox',
                quantity: 1,
                value: 0
            }]
        })
    )

    test('kills separate', async () => await parseExpect(
`2025-01-15 09:41:22 [System] [] You received Christmas Strongbox x (1) Value: 0.0000 PED
2025-01-15 09:42:23 [System] [] You received Shrapnel x (38231) Value: 3.82 PED`,
        {
            stats: {
                killsStats: {
                    total: 2,
                    count: 2,
                    history: [{
                        time: gameTime('2025-01-15 09:42:23'),
                        value: 1
                    }, {
                        time: gameTime('2025-01-15 09:41:22'),
                        value: 1
                    }]
                },
            },
            loot: [{
                name: 'Shrapnel',
                quantity: 38231,
                value: 3.82
            }, {
                name: 'Christmas Strongbox',
                quantity: 1,
                value: 0
            }]
        })
    )

    test('kills interrupted', async () => await parseExpect(
`2025-07-20 19:55:20 [System] [] You received Hyperion Daily Voucher x (1) Value: 0.0000 PED
2025-07-20 19:55:20 [System] [] Mission completed (ARIS - Daily Hunting 3: Mortirex)
2025-07-20 19:55:21 [System] [] You received Animal Pancreas Oil x (7) Value: 3.50 PED
2025-07-20 19:55:21 [System] [] You received Shrapnel x (19222) Value: 1.92 PED`,
        {
            event: [{
                action: "missionCompleted",
                data: ["ARIS - Daily Hunting 3: Mortirex"],
                message: "Mission completed (ARIS - Daily Hunting 3: Mortirex)",
                time: gameTime('2025-07-20 19:55:20'),
            }],
            loot: [{
                name: 'Shrapnel',
                quantity: 19222,
                value: 1.92
            }, {
                name: 'Animal Pancreas Oil',
                quantity: 7,
                value: 3.5
            }, {
                name: 'Hyperion Daily Voucher',
                quantity: 1,
                value: 0
            }],
            stats: {
                killsStats: {
                    total: 1,
                    count: 1,
                    history: [{ time: gameTime('2025-07-20 19:55:20'), value: 1 }]
                },
            }
        }
    ))

    test('repairs', async () => await parseExpect(
`2025-01-21 07:27:10 [System] [] The vehicle's Structural Integrity restored by 29.6
2025-01-21 07:27:10 [System] [] Vehicle took 64.6 points of damage
2025-01-21 07:27:12 [System] [] You restored the vehicle's Structural Integrity by 89.5`,
        {
            stats: {
                youRepaired: { total: 89.5, count: 1, history: [{ time: gameTime('2025-01-21 07:27:12'), value: 89.5 }] },
                vehicleDamage: { total: 64.6, count: 1, history: [expect.objectContaining({ time: gameTime('2025-01-21 07:27:10'), value: 64.6 })] },
                vehicleRepaired: { total: 29.6, count: 1, history: [{ time: gameTime('2025-01-21 07:27:10'), value: 29.6 }] }
            }
        }
    ))

    test('damage', async () => await parseExpect(
`2025-01-16 07:21:41 [System] [] You inflicted 134.0 points of damage
2025-01-16 07:22:08 [System] [] You took 40.9 points of damage`,
        {
            stats: {
                damageInflicted: { total: 134.0, count: 1, history: [{ time: gameTime('2025-01-16 07:21:41'), value: 134.0 }] },
                damageTaken: { total: 40.9, count: 1, history: [{ time: gameTime('2025-01-16 07:22:08'), value: 40.9 }] }
            }
        }
    ))

    test('heal', async () => await parseExpect(
`2025-01-16 07:21:38 [System] [] You healed yourself 41.4 points`,
        {
            stats: {
                selfHeal: { total: 41.4, count: 1, history: [{ time: gameTime('2025-01-16 07:21:38'), value: 41.4 }] }
            }
        }
    ))

    test('ammo', async () => await parseExpect(
`2025-01-16 07:21:32 [System] [] You received Universal Ammo x (6995622) Value: 699.56 PED`,
        {
            stats: {
                universalAmmo: { total: 699.56, count: 1, history: [{ time: gameTime('2025-01-16 07:21:32'), value: 699.56 }] }
            }
        }
    ))

    test('enter vehicle', async () => await parseExpect(
`2025-01-21 08:56:10 [System] [] Top Right Gunner entered the vehicle`,
        {
            event: [{
                time: gameTime('2025-01-21 08:56:10'),
                action: 'enteredVehicle',
                data: ['Top Right Gunner'],
                message: 'Top Right Gunner entered the vehicle'
            }],
        }
    ))

    test('mineral resource', async () => await parseExpect(
`2025-01-27 06:41:45 [System] [] You received Mineral Resource Deed x (1) Value: 0.0000 PED`,
        {
            stats: {
                mineralResource: { total: 0, count: 1, history: [{ time: gameTime('2025-01-27 06:41:45'), value: 0 }] }
            }
        }
    ))

    test('energy matter resource', async () => await parseExpect(
`2025-01-27 06:49:55 [System] [] You received Energy Matter Resource Deed x (1) Value: 0.0000 PED`,
        {
            stats: {
                energyMatterResource: { total: 0, count: 1, history: [{ time: gameTime('2025-01-27 06:49:55'), value: 0 }] }
            }
        }
    ))

    test('new rank', async () => await parseExpect(
`2025-01-28 19:56:15 [System] [] You have gained 0.3984 experience in your Mining Laser Operator skill
2025-01-28 19:56:15 [System] [] You have gained a new rank in Mining Laser Operator!`,
        {
            skill: [{
                name: 'Mining Laser Operator',
                value: 0.3984,
                count: 1
            }],
            event: [{
                action: 'newRank',
                data: ['Mining Laser Operator'],
                time: gameTime('2025-01-28 19:56:15'),
                message: 'You have gained a new rank in Mining Laser Operator!'
            }]
        }
    ))

    test('discovery', async () => await parseExpect(
`2025-01-28 21:20:43 [Globals] [] Nanashana Nana Itsanai is the first colonist to discover Genesis Star Ivaldi III (L) Blueprint (L)! A record has been added to the Hall of Fame!`,
        {
            global: [{
                time: gameTime('2025-01-28 21:20:43'),
                type: 'discover',
                player: 'Nanashana Nana Itsanai',
                name: 'Genesis Star Ivaldi III (L) Blueprint (L)',
                value: undefined!,
                isHoF: true,
                isATH: false
            }]
        }
    ))

    test('person not wounded', async () => await parseExpect(
`2025-01-29 06:55:35 [System] [] That person isn't wounded`,
        {
            event: [{
                time: gameTime('2025-01-29 06:55:35'),
                action: 'personNotWounded',
                data: [],
                message: 'That person isn\'t wounded'
            }]
        }
    ))

    test('destroyed', async () => await parseExpect(
`2025-01-29 07:56:23 [System] [] Quad-Wing Interceptor (L) was destroyed by the tough Pirate Shank Outcast`,
        {
            event: [{
                time: gameTime('2025-01-29 07:56:23'),
                action: 'destroyed',
                data: ['Quad-Wing Interceptor (L)', 'Pirate Shank Outcast'],
                message: 'Quad-Wing Interceptor (L) was destroyed by the tough Pirate Shank Outcast'
            }]
        }
    ))

    test ('defeated', async () => await parseExpect(
`2025-01-29 07:54:24 [Globals] [] Kathrynn Katy Simmons defeated 15 others as a Yule Daudaormur ! A record has been added to the Hall of Fame!`,
        {
            global: [{
                time: gameTime('2025-01-29 07:54:24'),
                type: 'defeated',
                player: 'Kathrynn Katy Simmons',
                name: 'Yule Daudaormur',
                value: 15,
                isHoF: true,
                isATH: false
            }]
        }
    ))

    test('item damaged', async () => await parseExpect(
`2025-01-29 16:31:00 [System] [] The item is damaged`,
        {
            event: [{
                time: gameTime('2025-01-29 16:31:00'),
                action: 'itemDamaged',
                data: [],
                message: 'The item is damaged'
            }]
        }
    ))

    test('new skill', async () => await parseExpect(
`2025-02-13 18:56:50 [System] [] Congratulations, you have acquired a new skill; Integrity Analysis`,
        {
            event: [{
                time: gameTime('2025-02-13 18:56:50'),
                action: 'newSkill',
                data: [ 'Integrity Analysis' ],
                message: 'Congratulations, you have acquired a new skill; Integrity Analysis'
            }]
        }
    ))

    test('auction created', async () => await parseExpect(
`2025-02-15 16:13:30 [System] [] Auction successfully created`,
        {
            event: [{
                time: gameTime('2025-02-15 16:13:30'),
                action: 'auctionCreated',
                data: [ ],
                message: 'Auction successfully created'
            }]
        }
    ))

    test('vehicle to storage', async () => await parseExpect(
`2025-02-15 17:18:15 [System] [] The vehicle (Scavenged Skyripper (L)) is returned to planet storage, where you can recover it`,
        {
            event: [{
                time: gameTime('2025-02-15 17:18:15'),
                action: 'vehicleRecoveredStorage',
                data: [ 'Scavenged Skyripper (L)' ],
                message: 'The vehicle (Scavenged Skyripper (L)) is returned to planet storage, where you can recover it'
            }]
        }
    ))

    // It is possible to receive a kill loot and a mission completed at the same time, like in 'kills interrupted'
    test.failing('ignore complete as loot group', async () => await parseExpect(
`2025-02-18 07:53:42 [System] [] You received Blazar Fragment x (200) Value: 0.0020 PED
2025-02-18 07:53:42 [System] [] Mission completed (GenStar Mining Initiative - Asteroids)
2025-02-18 07:53:42 [System] [] You received Recycling Scrip x (1) Value: 0.0100 PED`,
        {
            loot: [
                {name:"Recycling Scrip",quantity:1,value:0.01},
                {name:"Blazar Fragment",quantity:200,value:0.002}
            ],
            event: [{
                time: gameTime('2025-02-18 07:53:42'),
                action: 'missionCompleted',
                data: [ 'GenStar Mining Initiative - Asteroids' ],
                message: 'Mission completed (GenStar Mining Initiative - Asteroids)'
            }]
        }
    ))

    test('stone, no kill', async () => await parseExpect(
`2025-03-02 06:48:04 [System] [] You received Brukite x (48) Value: 0.0004 PED`,
        {
            loot: [
                {name:"Brukite",quantity:48,value:0.0004}
            ]
        }
    ))
    
    test('fruit, no kill', async () => await parseExpect(
`2025-03-02 07:08:01 [System] [] You received Caroot x (26) Value: 0.0002 PED`,
        {
            loot: [
                {name:"Caroot",quantity:26,value:0.0002}
            ]
        }
    ))

    test('enhancer broken, no kill', async () => await parseExpect(
`2025-03-02 07:20:50 [System] [] You received Shrapnel x (8000) Value: 0.8000 PED
2025-03-02 07:20:50 [System] [] Your enhancer Weapon Damage Enhancer 2 on your ArMatrix BP-65 (L) broke. You have 4 enhancers remaining on the item. You received 0.8000 PED Shrapnel.`,
        {
            enhancerBroken: [{
                enhancer: "Weapon Damage Enhancer 2",
                item: "ArMatrix BP-65 (L)",
                received: 0.8,
                remaining: 4,
                time: gameTime('2025-03-02 07:20:50'),
            }],
            loot: [
                {name:"Shrapnel",quantity:8000,value:0.8}
            ]
        }
    ))

    test('healed', async () => await parseExpect(
`2025-03-04 21:16:29 [System] [] You were healed 54.0 points by .sGC) Zoka`,
        {
            stats: {
                youWereHealed: { total: 54.0, count: 1, history: [{ time: gameTime('2025-03-04 21:16:29'), value: 54.0 }] }
            }
        }
    ))

    test('request sent', async () => await parseExpect(
`2025-03-04 21:26:22 [System] [] Request sent`,
        {
            event: [{
                time: gameTime('2025-03-04 21:26:22'),
                action: 'requestSent',
                data: [ ],
                message: 'Request sent'
            }]
        }
    ))

    test('healing decreased', async () => await parseExpect(
`2025-03-09 06:36:59 [System] [] Healing was decreased by 10.0% by an Effect Over Time`,
        {
            event: [{
                time: gameTime('2025-03-09 06:36:59'),
                action: 'healingDecreased',
                data: [ '10.0%' ],
                message: 'Healing was decreased by 10.0% by an Effect Over Time'
            }]
        }
    ))

    test('concentration affected', async () => await parseExpect(
`2025-03-15 08:56:53 [System] [] Mindforce concentration was affected due to being hit`,
        {
            event: [{
                time: gameTime('2025-03-15 08:56:53'),
                action: 'concentrationAffected',
                data: [ ],
                message: 'Mindforce concentration was affected due to being hit'
            }]
        }
    ))

    test('you are not wounded', async () => await parseExpect(
`2025-03-15 08:53:19 [System] [] You are not wounded`,
        {
            event: [{
                time: gameTime('2025-03-15 08:53:19'),
                action: 'youNotWounded',
                data: [ ],
                message: 'You are not wounded'
            }]
        }
    ))

    test('you healed', async () => await parseExpect(
`2025-03-15 08:56:53 [System] [] You healed wackadoodle wackadoodle wackadoodle with 40.3 points`,
        {
            stats: {
                youHealed: { total: 40.3, count: 1, history: [{ time: gameTime('2025-03-15 08:56:53'), value: 40.3 }] }
            }
        }
    ))

    test('killed', async () => await parseExpect(
`2025-03-15 20:03:10 [System] [] Nicholas Looser EnterGate killed Lucho MUCHO Ireton using a A&P Series Mayhem LP-100, Modified
2025-03-15 20:03:07 [System] [] Nicholas Looser EnterGate destroyed Scavenged Skyripper (L)`,
        {
            event: [{
                time: gameTime('2025-03-15 20:03:07'),
                action: 'playerDestroyed',
                data: ['Nicholas Looser EnterGate', 'Scavenged Skyripper (L)'],
                message: 'Nicholas Looser EnterGate destroyed Scavenged Skyripper (L)'
            }, {
                time: gameTime('2025-03-15 20:03:10'),
                action: 'playerKilled',
                data: ['Nicholas Looser EnterGate', 'Lucho MUCHO Ireton', 'A&P Series Mayhem LP-100, Modified'],
                message: 'Nicholas Looser EnterGate killed Lucho MUCHO Ireton using a A&P Series Mayhem LP-100, Modified'
            }]
        }
    ))

    test('ath', async () => await parseExpect(
`2025-03-27 12:32:37 [Globals] [] Daniel Danutu07 Ionut killed a creature (Sampling: TZ-15) with a value of 67638 PED! A record has been added to the Hall of Fame ALL TIME HIGH. Congratulations!`,
        {
            global: [{
                time: gameTime('2025-03-27 12:32:37'),
                player: 'Daniel Danutu07 Ionut',
                name: 'Sampling: TZ-15',
                type: 'hunt',
                value: 67638,
                isHoF: false,
                isATH: true
            }]
        }
    ))

    // TODO: fix test case
    test.skip('examined', async () => await parseExpect(
`2025-07-26 18:08:15 [System] [] hijacker hijacker27 inferno examined Storage Container in Akbal - Sector 3 and found something with a value of 81 PED!`,
        {
            global: [{
                time: gameTime('2025-07-26 18:08:15'),
                player: 'hijacker hijacker27 inferno',
                name: 'Storage Container',
                type: 'examined',
                value: 81,
                location: 'Akbal - Sector 3',
                isHoF: false,
                isATH: false
            }]
        }
    ))
})

describe('kill grouping', () => {
    let gameLogParser: GameLogParser
    let gameLogHistory: GameLogHistory

    beforeEach(() => {
        gameLogParser = new GameLogParser()
        gameLogHistory = new GameLogHistory()
        gameLogParser.onLines = (lines) => gameLogHistory.onLines(lines)
    })

    async function parseAndGetKills(lines: string): Promise<GameLogKill[]> {
        for (const line of lines.split('\n')) {
            await gameLogParser.onMessage(line)
        }
        return gameLogHistory.getGameLog().kills
    }

    test('single kill with multiple items grouped together', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const lines =
`2025-01-12 07:47:37 [System] [] You received Mayhem Token x (1) Value: 0.0000 PED
2025-01-12 07:47:37 [System] [] You received Shrapnel x (45745) Value: 4.57 PED`

        // ============================================================================
        // ACT
        // ============================================================================
        const kills = await parseAndGetKills(lines)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(kills).toHaveLength(1)
        expect(kills[0].time).toBe(gameTime('2025-01-12 07:47:37'))
        expect(kills[0].items).toHaveLength(2)
        expect(kills[0].total).toBeCloseTo(4.57, 2)
    })

    test('items within 1 second grouped into same kill', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const lines =
`2025-01-15 09:41:22 [System] [] You received Christmas Strongbox x (1) Value: 0.0000 PED
2025-01-15 09:41:23 [System] [] You received Shrapnel x (38231) Value: 3.82 PED`

        // ============================================================================
        // ACT
        // ============================================================================
        const kills = await parseAndGetKills(lines)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(kills).toHaveLength(1)
        expect(kills[0].items).toHaveLength(2)
        expect(kills[0].total).toBeCloseTo(3.82, 2)
    })

    test('items more than 1 second apart are separate kills', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const lines =
`2025-01-15 09:41:22 [System] [] You received Christmas Strongbox x (1) Value: 0.0000 PED
2025-01-15 09:42:23 [System] [] You received Shrapnel x (38231) Value: 3.82 PED`

        // ============================================================================
        // ACT
        // ============================================================================
        const kills = await parseAndGetKills(lines)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(kills).toHaveLength(2)
        expect(kills[0].time).toBe(gameTime('2025-01-15 09:42:23'))
        expect(kills[1].time).toBe(gameTime('2025-01-15 09:41:22'))
    })

    test('resources (ignored for kill count) still appear in kill groups', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const lines =
`2025-03-02 06:48:04 [System] [] You received Brukite x (48) Value: 0.0004 PED`

        // ============================================================================
        // ACT
        // ============================================================================
        const kills = await parseAndGetKills(lines)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(kills).toHaveLength(1)
        expect(kills[0].items[0].name).toBe('Brukite')
    })

    test('enhancer broken removes kill group', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const lines =
`2025-03-02 07:20:50 [System] [] You received Shrapnel x (8000) Value: 0.8000 PED
2025-03-02 07:20:50 [System] [] Your enhancer Weapon Damage Enhancer 2 on your ArMatrix BP-65 (L) broke. You have 4 enhancers remaining on the item. You received 0.8000 PED Shrapnel.`

        // ============================================================================
        // ACT
        // ============================================================================
        const kills = await parseAndGetKills(lines)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(kills).toHaveLength(0)
    })

    test('kill groups ordered newest first', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const lines =
`2024-12-23 17:08:58 [System] [] You received Shrapnel x (23362) Value: 2.33 PED
2024-12-23 17:09:18 [System] [] You received Shrapnel x (4212) Value: 0.4212 PED
2024-12-23 17:09:18 [System] [] You received Animal Adrenal Oil x (9) Value: 1.80 PED`

        // ============================================================================
        // ACT
        // ============================================================================
        const kills = await parseAndGetKills(lines)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(kills).toHaveLength(2)
        expect(kills[0].time).toBe(gameTime('2024-12-23 17:09:18'))
        expect(kills[0].items).toHaveLength(2)
        expect(kills[0].total).toBeCloseTo(2.2212, 4)
        expect(kills[1].time).toBe(gameTime('2024-12-23 17:08:58'))
        expect(kills[1].items).toHaveLength(1)
    })

    test('skill counts and duplicates merging', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const lines = [
            '2025-01-28 19:56:15 [System] [] You have gained 0.1000 experience in your Mining Laser Operator skill',
            '2025-01-28 19:56:20 [System] [] You have gained 0.2000 experience in your Mining Laser Operator skill',
            '2025-01-28 19:56:25 [System] [] You have gained 0.3000 experience in your Rifle skill'
        ]

        // ============================================================================
        // ACT
        // ============================================================================
        for (const line of lines) {
            await gameLogParser.onMessage(line)
        }
        const log = gameLogHistory.getGameLog()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(log.skill).toHaveLength(2)

        const mining = log.skill.find(s => s.name === 'Mining Laser Operator')
        expect(mining).toBeDefined()
        expect(mining!.value).toBeCloseTo(0.3000, 4)
        expect(mining!.count).toBe(2)

        const rifle = log.skill.find(s => s.name === 'Rifle')
        expect(rifle).toBeDefined()
        expect(rifle!.value).toBeCloseTo(0.3000, 4)
        expect(rifle!.count).toBe(1)
    })
})

describe('durable game-log source', () => {
    const createArea = () => {
        const values = new Map<string, any>()
        return { values, area: { get: async (key: string) => values.get(key), set: async (key: string, value: any) => { values.set(key, JSON.parse(JSON.stringify(value))) }, remove: async (key: string) => { values.delete(key) }, clear: async () => { values.clear() } } }
    }
    const line = (serial: number) => ({ serial, time: serial * 2000, channel: 'System', player: '', message: 'Loot', data: { loot: { name: 'Ore', quantity: 1, value: 1 } } })

    it.each([false, true])('automatically retries a failed batch without another line, uncertain commit %s', async uncertain => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0, unreadable = false
        const history = new GameLogHistory(undefined, 10)
        await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
        const set = area.set, get = area.get
        area.set = async (key, value) => {
            if (key !== 'game-log-source-head-v1') return set(key, value)
            if (uncertain) { await set(key, value); unreadable = true }
            throw new Error('write failed')
        }
        area.get = async key => { if (unreadable && key === 'game-log-source-head-v1') throw new Error('read failed'); return get(key) }
        await expect(history.onLines([line(1)])).rejects.toThrow()
        area.set = set; area.get = get
        // ============================================================================
        // ACT
        // ============================================================================
        await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Retry did not complete')), 2000)
            history.subscribeOnChanged(async () => {
                if (!history.getSourceError() && history.getSourceSnapshot()?.events.length === 1) { clearTimeout(timeout); resolve() }
            })
        })
        const restored = await new GameLogJournal(area).load()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored!.events.map(event => event.serial)).toEqual([1])
        expect(history.getGameLog().loot[0].quantity).toBe(1)
        expect(history.getSourceError()).toBe('')
    })

    it('copies a consistent committed snapshot while later events arrive', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
        await history.onLines(Array.from({ length: 600 }, (_, index) => line(index + 1)))
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = history.getSourceSnapshotAsync()
        await history.onLines([line(601)])
        const snapshot = await pending
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(snapshot!.events).toHaveLength(600)
        expect(snapshot!.current.loot.find(item => item.name === 'Ore')?.quantity).toBe(600)
        expect(history.getSourceSnapshot()!.events).toHaveLength(601)
    })

    it('projects the journal for stream calculations without reading the separate current aggregate', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { GameLogVariablesBuilder } = require('./gameLogVariablesBuilder')
        const { area } = createArea()
        let nextId = 0
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
        await history.onLines(Array.from({ length: 600 }, (_, index) => line(index + 1)))
        const source = (history as any).source
        const current = source.current
        Object.defineProperty(source, 'current', { configurable: true, get: () => { throw new Error('The current aggregate was read') } })
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const variables = await new GameLogVariablesBuilder(history).getVariables({})
            const projected = variables.find(entry => entry.name === 'gameLogSource')!.value as any
            projected.events[0].data.loot.name = 'changed'
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(projected.events).toHaveLength(600)
            expect(projected.current).toBeUndefined()
            expect(source.events[0].data.loot.name).toBe('Ore')
        } finally { Object.defineProperty(source, 'current', { configurable: true, writable: true, value: current }) }
    })

    it('keeps the stream projection consistent when events are appended during copying', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
        await history.onLines(Array.from({ length: 600 }, (_, index) => line(index + 1)))
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = history.getStreamSourceSnapshotAsync()
        await history.onLines([line(601)])
        const projected = await pending
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(projected!.events).toHaveLength(600)
        expect(history.getSourceSnapshot()!.events).toHaveLength(601)
    })

    it('reuses an owned unchanged stream projection without exposing the cached snapshot', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const stages: string[] = []
        const history = new (GameLogHistory as any)((stage: string) => stages.push(stage), 1000, true) as GameLogHistory
        const source = { checkpoint: emptyGameLogData(), current: emptyGameLogData(), events: Array.from({ length: 5000 }, (_, index) => line(index + 1)), resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
        ;(history as any).source = source
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const first = await history.getStreamSourceSnapshotAsync()
            first!.events[0].data.loot!.name = 'changed'
            const second = await history.getStreamSourceSnapshotAsync()
            const reused = stages.includes('log.stream-source.cache-hit')
            source.events.push(line(5001))
            stages.length = 0
            const changed = await history.getStreamSourceSnapshotAsync()
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(reused).toBe(true)
            expect(second!.events[0].data.loot!.name).toBe('Ore')
            expect(changed!.events).toHaveLength(5001)
            expect(stages).not.toContain('log.stream-source.cache-hit')
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })

    it('extends an owned projection for new events without copying the old journal again', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const stages: string[] = []
        const history = new (GameLogHistory as any)((stage: string) => stages.push(stage), 1000, true) as GameLogHistory
        const shared = { label: 'shared' }
        const first = line(1) as any
        first.extra = shared
        const source = { checkpoint: emptyGameLogData(), current: emptyGameLogData(), events: [first, ...Array.from({ length: 4999 }, (_, index) => line(index + 2))], resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
        ;(history as any).source = source
        try {
            const before = await history.getStreamSourceSnapshotAsync()
            const added = line(5001) as any
            added.extra = shared
            source.events.push(added)
            stages.length = 0
            // ============================================================================
            // ACT
            // ============================================================================
            const after = await history.getStreamSourceSnapshotAsync()
            ;(after!.events[0] as any).extra.label = 'changed'
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(stages).toContain('log.stream-source.incremental')
            expect(after!.events).toHaveLength(5001)
            expect((after!.events[5000] as any).extra).toBe((after!.events[0] as any).extra)
            expect((before!.events[0] as any).extra.label).toBe('shared')
            expect(shared.label).toBe('shared')
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })

    it('keeps incremental projections consistent when another event arrives during copying', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const history = new (GameLogHistory as any)(undefined, 1000, true) as GameLogHistory
        const source = { checkpoint: emptyGameLogData(), current: emptyGameLogData(), events: Array.from({ length: 5000 }, (_, index) => line(index + 1)), resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
        ;(history as any).source = source
        try {
            await history.getStreamSourceSnapshotAsync()
            source.events.push(...Array.from({ length: 600 }, (_, index) => line(index + 5001)))
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = history.getStreamSourceSnapshotAsync()
            source.events.push(line(5601))
            const before = await pending
            const after = await history.getStreamSourceSnapshotAsync()
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(before!.events).toHaveLength(5600)
            expect(after!.events).toHaveLength(5601)
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })

    it('keeps a projection when events arrive during its creation and then adds only the new ones', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const stages: string[] = []
        const history = new (GameLogHistory as any)((stage: string) => stages.push(stage), 1000, true) as GameLogHistory
        const source = { checkpoint: emptyGameLogData(), current: emptyGameLogData(), events: Array.from({ length: 600 }, (_, index) => line(index + 1)), resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
        ;(history as any).source = source
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const lengths: number[] = []
            const cached: number[] = []
            for (let call = 0; call < 3; call++) {
                const pending = history.getStreamSourceSnapshotAsync()
                // A hunt delivers events while every projection is being built.
                source.events.push(...Array.from({ length: 300 }, (_, index) => line(source.events.length + index + 1)))
                lengths.push((await pending)!.events.length)
                cached.push((history as any).streamProjectionCache?.length)
            }
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(lengths).toEqual([600, 900, 1200])
            expect(cached).toEqual([600, 900, 1200])
            expect(stages.filter(stage => stage === 'log.stream-source.incremental')).toHaveLength(2)
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })

    it('reuses an owned projection with unusual numbers without marking it as ordinary', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const stages: string[] = []
        const history = new (GameLogHistory as any)((stage: string) => stages.push(stage), 1000, true) as GameLogHistory
        const item = line(1) as any
        item.extra = { value: NaN }
        ;(history as any).source = { checkpoint: emptyGameLogData(), current: emptyGameLogData(), events: [item], resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await history.getStreamSourceSnapshotAsync()
            const second = await history.getStreamSourceSnapshotAsync()
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(stages).toContain('log.stream-source.cache-hit')
            expect(Number.isNaN((second!.events[0] as any).extra.value)).toBe(true)
            expect(history.isTrustedSourceSnapshot(second!)).toBe(false)
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })

    it('owns appended events before reusing a stream projection', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0
        const history = new (GameLogHistory as any)(undefined, 1000, true) as GameLogHistory
        await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
        const incoming = line(1)
        // ============================================================================
        // ACT
        // ============================================================================
        await history.onLines([incoming])
        incoming.data.loot!.name = 'changed by caller'
        const projected = await history.getStreamSourceSnapshotAsync()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(projected!.events[0].data.loot!.name).toBe('Ore')
    })

    it('measures populated stream projection and full journal snapshot costs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const history = new GameLogHistory()
        const current = emptyGameLogData()
        current.raw = Array.from({ length: 1000 }, (_, index) => line(index + 1))
        ;(history as any).source = { checkpoint: emptyGameLogData(), current, events: Array.from({ length: 5000 }, (_, index) => line(index + 1)), resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const full: number[] = [], projected: number[] = []
            for (let i = 0; i < 5; i++) {
                let started = performance.now(); await history.getSourceSnapshotAsync(); full.push(performance.now() - started)
                started = performance.now(); await history.getStreamSourceSnapshotAsync(); projected.push(performance.now() - started)
            }
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect((await history.getStreamSourceSnapshotAsync())!.events).toHaveLength(5000)
            full.sort((a, b) => a - b); projected.sort((a, b) => a - b)
            console.info(`Game-log snapshot benchmark: 5000 events, 1000 current records; full p50=${full[2].toFixed(1)}ms max=${full[4].toFixed(1)}ms; stream p50=${projected[2].toFixed(1)}ms max=${projected[4].toFixed(1)}ms`)
        } finally { if (!original) delete (globalThis as any).structuredClone }
    }, 30000)

    it('preserves shared event references across snapshot batches', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const { area } = createArea()
        let nextId = 0
        const history = new GameLogHistory()
        try {
            await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
            const shared = { name: 'Ore', quantity: 1, value: 1 }
            await history.onLines(Array.from({ length: 600 }, (_, index) => ({ ...line(index + 1), data: { loot: shared } })))
            // ============================================================================
            // ACT
            // ============================================================================
            const snapshot = await history.getSourceSnapshotAsync()
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(snapshot!.events[0].data.loot).toBe(snapshot!.events[599].data.loot)
            expect(snapshot!.events[0].data.loot).not.toBe(shared)
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })

    it('cancels a long source snapshot between batches', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
        await history.onLines(Array.from({ length: 600 }, (_, index) => line(index + 1)))
        const controller = new AbortController()
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = history.getSourceSnapshotAsync(controller.signal)
        controller.abort()
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        expect(history.getSourceSnapshot()!.events).toHaveLength(600)
    })

    it('reuses only verified journal snapshots and isolates edited modules', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { GameLogVariablesBuilder, isTrustedGameLogSource } = require('./gameLogVariablesBuilder')
        const { evaluateSharedModulesAsync } = require('./sharedFormulaModules')
        const { initialSharedModules } = require('../../stream/defaultFormulaModules')
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const { area } = createArea()
        let nextId = 0
        const history = new GameLogHistory()
        try {
            await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
            await history.onLines(Array.from({ length: 600 }, (_, index) => line(index + 1)))
            const entries = await new GameLogVariablesBuilder(history).getVariables({})
            const source = entries.find((entry: any) => entry.name === 'gameLogSource')!.value as any
            const module = initialSharedModules().find((item: any) => item.id === 'gameLogEvents')!
            const edited = { id: 'edited', name: 'Edited', dependencies: [], source: 'gameLogSource.events[0].data.loot.name = "changed"; var done = true;' }
            const stages: string[] = []
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await evaluateSharedModulesAsync([edited, module], { gameLogSource: source }, undefined, undefined, { directEvaluation: true, timing: (stage: string) => stages.push(stage) })
            ;(result.outputs.gameLogEvents as any).recentLines[0].data.loot.name = 'output edit'
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(isTrustedGameLogSource(source)).toBe(true)
            expect(isTrustedGameLogSource(structuredClone(source))).toBe(false)
            expect(source.events[0].data.loot.name).toBe('Ore')
            expect(source.events[599].data.loot.name).toBe('Ore')
            expect(stages).toContain('module.game-log.native')
            expect(stages).not.toContain('module.game-log.validate')
        } finally { if (!original) delete (globalThis as any).structuredClone }
    }, 30000)

    it('does not trust a journal snapshot containing non-finite data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { GameLogVariablesBuilder, isTrustedGameLogSource } = require('./gameLogVariablesBuilder')
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const { area } = createArea()
        const history = new GameLogHistory()
        try {
            await history.attachJournal(new GameLogJournal(area, () => 'page'), emptyGameLogData())
            // ============================================================================
            // ACT
            // ============================================================================
            await history.onLines([{ ...line(1), extra: NaN } as any])
            const entries = await new GameLogVariablesBuilder(history).getVariables({})
            const source = entries.find((entry: any) => entry.name === 'gameLogSource')!.value
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(isTrustedGameLogSource(source)).toBe(false)
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })

    it('preserves unusual snapshot values through the conservative fallback', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { GameLogVariablesBuilder, isTrustedGameLogSource } = require('./gameLogVariablesBuilder')
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const { area } = createArea()
        const history = new GameLogHistory()
        try {
            await history.attachJournal(new GameLogJournal(area, () => 'page'), emptyGameLogData())
            await history.onLines([{ ...line(1), extra: new Date('2020-01-01T00:00:00Z') } as any])
            // ============================================================================
            // ACT
            // ============================================================================
            const entries = await new GameLogVariablesBuilder(history).getVariables({})
            const source = entries.find((entry: any) => entry.name === 'gameLogSource')!.value as any
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(isTrustedGameLogSource(source)).toBe(false)
            expect(Object.prototype.toString.call(source.events[0].extra)).toBe('[object Date]')
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })

    it('keeps the original committed version when a late batch needs full cloning', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { serialize, deserialize } = require('v8')
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const { area } = createArea()
        let nextId = 0
        const history = new GameLogHistory()
        try {
            await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
            const events: any[] = Array.from({ length: 1500 }, (_, index) => line(index + 1))
            events[300].extra = new Date('2020-01-01T00:00:00Z')
            await history.onLines(events)
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = history.getSourceSnapshotAsync()
            await history.onLines([line(1501)])
            const snapshot = await pending
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(snapshot!.events).toHaveLength(1500)
            expect(snapshot!.current.loot.find(item => item.name === 'Ore')?.quantity).toBe(1500)
            expect(Object.prototype.toString.call((snapshot!.events[300] as any).extra)).toBe('[object Date]')
        } finally { if (!original) delete (globalThis as any).structuredClone }
    }, 30000)

    it('keeps a snapshot consistent when a session is reset during copying', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, () => String(++nextId)), emptyGameLogData())
        await history.onLines(Array.from({ length: 600 }, (_, index) => line(index + 1)))
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = history.getSourceSnapshotAsync()
        await history.clearSession()
        const snapshot = await pending
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(snapshot!.events).toHaveLength(600)
        expect(snapshot!.current.loot.find(item => item.name === 'Ore')?.quantity).toBe(600)
        expect(history.getSourceSnapshot()!.events).toEqual([])
    })

    it('retains all source events and restores the committed aggregate after restart', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0; const id = () => String(++nextId)
        const legacy = emptyGameLogData()
        legacy.loot = [{ name: 'Old', quantity: 4, value: 2 }]
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, id), legacy)
        const events = Array.from({ length: 1001 }, (_, index) => line(index + 1))
        // ============================================================================
        // ACT
        // ============================================================================
        await history.onLines(events)
        const restored = new GameLogHistory()
        await restored.attachJournal(new GameLogJournal(area, id), emptyGameLogData())
        const source = restored.getSourceSnapshot()!
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(source.checkpoint.loot).toEqual(legacy.loot)
        expect(source.events).toHaveLength(1001)
        expect(source.resetPositions).toEqual([1001])
        expect(source.events[0].data.loot?.quantity).toBe(1)
        expect(restored.getGameLog().loot.find(item => item.name === 'Ore')?.quantity).toBe(1001)
        expect(restored.getGameLog().raw).toHaveLength(1000)
    })

    it('restores source events when an interrupted session reset is undone', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0; const id = () => String(++nextId)
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, id), emptyGameLogData())
        await history.onLines([line(1)])
        const prior = JSON.parse(JSON.stringify(history.getGameLog()))
        // ============================================================================
        // ACT
        // ============================================================================
        await history.clearSession()
        await history.onLines([line(2)])
        await history.setGameLog(prior)
        const restored = new GameLogHistory()
        await restored.attachJournal(new GameLogJournal(area, id))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored.getGameLog()).toEqual(prior)
        expect(restored.getSourceSnapshot()?.events.map(event => event.serial)).toEqual([1])
    })

    it('does not change the live aggregate when the journal commit fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0; const id = () => String(++nextId)
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, id), emptyGameLogData())
        const set = area.set
        area.set = async (key, value) => { if (key === 'game-log-source-head-v1') throw new Error('disk full'); await set(key, value) }
        // ============================================================================
        // ACT
        // ============================================================================
        await expect(history.onLines([line(1)])).rejects.toThrow('disk full')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(history.getGameLog()).toEqual(emptyGameLogData())
        expect(history.getSourceSnapshot()?.events).toEqual([])
        expect(history.getSourceError()).toContain('could not be saved')
        // Retry with a later event after the storage failure clears.
        area.set = set
        await history.onLines([line(2)])
        expect(history.getSourceSnapshot()?.events.map(event => event.serial)).toEqual([1, 2])
        expect(history.getGameLog().loot[0].quantity).toBe(2)
        expect(history.getSourceError()).toBe('')
    })

    it('keeps the legacy aggregate available if the source journal cannot be loaded', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        const legacy = emptyGameLogData()
        legacy.loot = [{ name: 'Old', quantity: 4, value: 2 }]
        const get = area.get
        area.get = async () => { throw new Error('unavailable') }
        const history = new GameLogHistory()
        // ============================================================================
        // ACT
        // ============================================================================
        await history.attachJournal(new GameLogJournal(area, () => 'page'), legacy)
        const error = history.getSourceError()
        area.get = get
        await history.onLines([line(1)])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(error).toContain('could not be loaded')
        expect(history.getSourceError()).toBe('')
        expect(history.getSourceSnapshot()?.checkpoint.loot).toEqual(legacy.loot)
        expect(history.getSourceSnapshot()?.events).toHaveLength(1)
    })

    it('reconciles an uncertain committed batch before appending later events', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0; const id = () => String(++nextId)
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, id), emptyGameLogData())
        const set = area.set, get = area.get
        let unreadable = false
        area.set = async (key, value) => { await set(key, value); if (key === 'game-log-source-head-v1') { unreadable = true; throw new Error('late failure') } }
        area.get = async key => { if (unreadable && key === 'game-log-source-head-v1') throw new Error('read failed'); return get(key) }
        // ============================================================================
        // ACT
        // ============================================================================
        await expect(history.onLines([line(1)])).rejects.toThrow('outcome is unknown')
        area.set = set; area.get = get
        await history.onLines([line(2)])
        const restored = new GameLogHistory()
        await restored.attachJournal(new GameLogJournal(area, id))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored.getSourceSnapshot()?.events.map(event => event.serial)).toEqual([1, 2])
        expect(restored.getGameLog().loot[0].quantity).toBe(2)
        expect(history.getSourceError()).toBe('')
    })

    it('exposes the checkpoint and parsed events as source inputs to formula modules', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { GameLogVariablesBuilder } = require('./gameLogVariablesBuilder')
        const { area } = createArea()
        let nextId = 0; const id = () => String(++nextId)
        const history = new GameLogHistory()
        const checkpoint = emptyGameLogData()
        checkpoint.loot = [{ name: 'Old', quantity: 1, value: 1 }]
        await history.attachJournal(new GameLogJournal(area, id), checkpoint)
        await history.onLines([line(1)])
        // ============================================================================
        // ACT
        // ============================================================================
        const entries = await new GameLogVariablesBuilder(history).getVariables({})
        const source = entries.find((entry: any) => entry.name === 'gameLogSource')!.value
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(source.checkpoint.loot).toEqual(checkpoint.loot)
        expect(source.events.map((event: any) => event.serial)).toEqual([1])
        expect(source.current).toBeUndefined()
        expect(entries.some((entry: any) => entry.name === 'raw')).toBe(false)
    })

    it('coalesces a burst into one durable batch without losing order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0; const id = () => String(++nextId)
        const set = area.set; let headWrites = 0
        area.set = async (key, value) => { if (key === 'game-log-source-head-v1') headWrites++; await set(key, value) }
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, id), emptyGameLogData())
        headWrites = 0
        // ============================================================================
        // ACT
        // ============================================================================
        await Promise.all(Array.from({ length: 100 }, (_, index) => history.onLines([line(index + 1)])))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(headWrites).toBe(1)
        expect(history.getSourceSnapshot()?.events.map(event => event.serial)).toEqual(Array.from({ length: 100 }, (_, index) => index + 1))
        expect(history.getGameLog().loot[0].quantity).toBe(100)
    })

    it('orders a session reset between batches submitted before and after it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GameLogJournal } = require('./gameLogJournal')
        const { area } = createArea()
        let nextId = 0; const id = () => String(++nextId)
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, id), emptyGameLogData())
        // ============================================================================
        // ACT
        // ============================================================================
        const before = history.onLines([line(1)])
        const reset = history.clearSession()
        const after = history.onLines([line(2)])
        await Promise.all([before, reset, after])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(history.getSourceSnapshot()?.events.map(event => event.serial)).toEqual([2])
        expect(history.getGameLog().loot[0].quantity).toBe(1)
    })
})

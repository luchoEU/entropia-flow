import { SetStage } from './sheetsStages'
import { createBudgetSheet, getBudgetSheet, getLastRow, getSheetUrl, hasBudgetSheet, saveUpdatedCells, setDayDate } from './sheetsUtils'
import { GoogleSpreadsheet } from 'google-spreadsheet'

const DATE_COLUMN = 0
const BUDGET_COLUMN = 1
const CHANGE_COLUMN = 2
const REASON_COLUMN = 3
const PED_COLUMN = 4
const MATERIAL_COLUMN = 5

const TITLE_ROW = 0
const UNIT_VALUE_ROW = 1
const MARKUP_ROW = 2
const CURRENT_ROW = 3
const TOTAL_MU_ROW = 4
const TOTAL_ROW = 5
const START_ROW = 6

interface BudgetSheetGetInfo {
    total: number
    totalMU: number
    peds: number
    materials: { [name: string] : {
        unitValue: number
        markup: number
        current: number
        totalMU: number
        total: number
    }}
}

interface BudgetInfoData {
    itemName: string
    materials?: {
        name: string
        unitValue: number
        markup: number
    }[]
}

interface BudgetLineData {
    date: number
    reason: string
    ped?: number
    materials: {
        name: string
        quantity: number
    }[]
}

class BudgetSheet {
    private setStage: SetStage
    private sheet: any
    private row: number | undefined
    private url: string | undefined

    constructor(setStage: SetStage) {
        this.setStage = setStage
    }

    public async save(): Promise<void> {
        await saveUpdatedCells(this.sheet, this.setStage)
        this.row = await this.getLastRow()
    }

    private addTitle(column: number, title: string, unitValue?: number, markup?: number) {
        const cell = this.sheet.getCell(TITLE_ROW, column)
        cell.value = title
        cell.backgroundColor = { blue: 1 }
        cell.textFormat = { foregroundColor: { red: 1, green: 1, blue: 1 } }

        if (unitValue !== undefined) {
            this.sheet.getCell(UNIT_VALUE_ROW, column).value = unitValue
            this.sheet.getCell(MARKUP_ROW, column).value = markup ?? 1
            this.sheet.getCell(MARKUP_ROW, column).numberFormat = { type: 'PERCENT', pattern: '0.00%' }
            this.sheet.getCell(CURRENT_ROW, column).formula = `=SUM(${cell.a1Column}${START_ROW+1}:${cell.a1Column})`
            this.sheet.getCell(TOTAL_MU_ROW, column).formula = `=${cell.a1Column}${UNIT_VALUE_ROW+1}*(${cell.a1Column}${MARKUP_ROW+1}-1)*${cell.a1Column}${CURRENT_ROW+1}`
            this.sheet.getCell(TOTAL_MU_ROW, column).numberFormat = { type: 'NUMBER', pattern: '0.00' }
            this.sheet.getCell(TOTAL_ROW, column).formula = `=${cell.a1Column}${UNIT_VALUE_ROW+1}*${cell.a1Column}${MARKUP_ROW+1}*${cell.a1Column}${CURRENT_ROW+1}`
            this.sheet.getCell(TOTAL_ROW, column).numberFormat = { type: 'NUMBER', pattern: '0.00' }
        }
    }

    public async create(doc: any, data: BudgetInfoData) {
        this.sheet = await createBudgetSheet(doc, this.setStage, data.itemName, TOTAL_ROW + 1, MATERIAL_COLUMN + (data.materials?.length || 0))
        this.url = getSheetUrl(this.sheet)

        this.addTitle(DATE_COLUMN, 'Date')
        this.addTitle(BUDGET_COLUMN, 'Budget')
        this.addTitle(CHANGE_COLUMN, 'Change')
        this.addTitle(REASON_COLUMN, 'Reason')
        this.sheet.getCell(UNIT_VALUE_ROW, REASON_COLUMN).value = 'Unit Value'
        this.sheet.getCell(MARKUP_ROW, REASON_COLUMN).value = 'Markup'
        this.sheet.getCell(CURRENT_ROW, REASON_COLUMN).value = 'Current'
        this.sheet.getCell(TOTAL_MU_ROW, REASON_COLUMN).value = 'Total MU'
        this.sheet.getCell(TOTAL_ROW, REASON_COLUMN).value = 'Total'
        this.addTitle(PED_COLUMN, 'PED', 1)

        let column = MATERIAL_COLUMN
        for (const m of data.materials || [])
            this.addTitle(column++, m.name, m.unitValue, m.markup)

        const firstLetter = this.sheet.getCell(0, PED_COLUMN).a1Column
        const lastLetter = this.sheet.getCell(0, column-1).a1Column
        this.sheet.getCell(TOTAL_MU_ROW, BUDGET_COLUMN).formula = `=SUM(${firstLetter}${TOTAL_MU_ROW+1}:${lastLetter}${TOTAL_MU_ROW+1})`
        this.sheet.getCell(TOTAL_ROW, BUDGET_COLUMN).formula = `=SUM(${firstLetter}${TOTAL_ROW+1}:${lastLetter}${TOTAL_ROW+1})`
        this.sheet.getCell(TOTAL_MU_ROW, CHANGE_COLUMN).value = 'SUM of'
        this.sheet.getCell(TOTAL_ROW, CHANGE_COLUMN).value = 'SUM of'

        this.row = START_ROW
        this.sheet.getCell(START_ROW, REASON_COLUMN).value = 'Start'
        await this.addBudget(START_ROW)
        this.addDate() // after addBudget because it loads the empty cells
        await this.sheet.saveUpdatedCells()
    }

    private addDate(date?: Date) {
        setDayDate(this.sheet, this.row!, DATE_COLUMN, 'A', date)
    }

    public async hasPage(doc: GoogleSpreadsheet, itemName: string): Promise<boolean> {
        return await hasBudgetSheet(doc, this.setStage, itemName)
    }

    public async load(doc: GoogleSpreadsheet, itemName: string): Promise<boolean> {
        this.sheet = await getBudgetSheet(doc, this.setStage, itemName)
        if (this.sheet !== undefined) {
            this.url = getSheetUrl(this.sheet)
            this.row = await this.getLastRow()
        }
        return this.sheet !== undefined
    }

    public getUrl(): string {
        return this.url!
    }

    public async getInfo(): Promise<BudgetSheetGetInfo> {
        const sheet = this.sheet
        const info: BudgetSheetGetInfo = {
            totalMU: Number(sheet.getCell(TOTAL_MU_ROW, BUDGET_COLUMN).value),
            total: Number(sheet.getCell(TOTAL_ROW, BUDGET_COLUMN).value),
            peds: Number(sheet.getCell(TOTAL_ROW, PED_COLUMN).value),
            materials: {}
        }
        for (let column = MATERIAL_COLUMN; column < sheet.columnCount; column++) {
            const get = (row: number) => sheet.getCell(row, column).value
            const materialName = get(TITLE_ROW)
            if (typeof materialName !== 'string' || !materialName.trim()) continue
            info.materials[materialName] = {
                unitValue: Number(get(UNIT_VALUE_ROW)),
                markup: Number(get(MARKUP_ROW)),
                current: Number(get(CURRENT_ROW)),
                totalMU: Number(get(TOTAL_MU_ROW)),
                total: Number(get(TOTAL_ROW)),
            }
        }
        return info
    }

    private async getLastRow(): Promise<number> {
        return Math.max(START_ROW, getLastRow(this.sheet, DATE_COLUMN) + 1)
    }

    private async addBudget(row: number): Promise<void> {
        // to use the budget sum
        await this.sheet.saveUpdatedCells()
        await this.sheet.loadCells()

        this.sheet.getCell(row, BUDGET_COLUMN).value = this.sheet.getCell(TOTAL_ROW, BUDGET_COLUMN).value
        this.sheet.getCell(row, BUDGET_COLUMN).numberFormat = { type: 'NUMBER', pattern: '0.00' }
        if (row > START_ROW) {
            const column = this.sheet.getCell(0, BUDGET_COLUMN).a1Column
            this.sheet.getCell(row, CHANGE_COLUMN).formula = `=${column}${row+1}-${column}${row}`
            this.sheet.getCell(row, CHANGE_COLUMN).numberFormat = { type: 'NUMBER', pattern: '0.00' }
        }
    }

    public async addLine(d: BudgetLineData): Promise<void> {
        this.addDate(new Date(d.date))
        this.sheet.getCell(this.row, REASON_COLUMN).value = d.reason

        if (d.ped !== undefined) {
            this.sheet.getCell(this.row, PED_COLUMN).value = d.ped
            this.sheet.getCell(this.row, PED_COLUMN).numberFormat = { type: 'NUMBER', pattern: '0.00' }
        }

        for (let column = PED_COLUMN; column < this.sheet.columnCount; column++) {
            const titleName = this.sheet.getCell(TITLE_ROW, column).value
            const material = d.materials.find(m => m.name === titleName)
            if (material !== undefined && material.quantity !== 0) {
                this.sheet.getCell(this.row, column).value = material.quantity
                if (column === PED_COLUMN) {
                    this.sheet.getCell(this.row, PED_COLUMN).numberFormat = { type: 'NUMBER', pattern: '0.00' }
                }
            }
        }
        await this.addBudget(this.row!)
        this.row!++
    }

    /** Add missing tracked items and guard retried writes with a stable reason marker. */
    public async addLineOnce(id: string, data: BudgetLineData, details: BudgetInfoData['materials'] = []): Promise<void> {
        const marker = `[flow:${id}]`
        for (let row = START_ROW; row < this.sheet.rowCount; row++) {
            if (String(this.sheet.getCell(row, REASON_COLUMN).value ?? '').endsWith(marker)) return
        }
        const known = new Set<string>()
        for (let column = PED_COLUMN; column < this.sheet.columnCount; column++) known.add(String(this.sheet.getCell(TITLE_ROW, column).value))
        const missing = [...new Set(data.materials.filter(item => item.quantity !== 0 && !known.has(item.name)).map(item => item.name))]
        const additions = missing.map(name => {
            const item = details.find(item => item.name === name)
            if (!item || !Number.isFinite(item.unitValue) || item.unitValue < 0) throw new Error(`Missing budget unit value for ${name}. Set its value before recording this entry.`)
            return item
        })
        if (additions.length || this.row! >= this.sheet.rowCount) {
            const firstColumn = this.sheet.columnCount
            await this.sheet.resize({ columnCount: firstColumn + additions.length, rowCount: Math.max(this.sheet.rowCount, this.row! + 100) })
            await this.sheet.loadCells()
            additions.forEach((item, index) => this.addTitle(firstColumn + index, item.name, item.unitValue, item.markup))
            const first = this.sheet.getCell(0, PED_COLUMN).a1Column
            const last = this.sheet.getCell(0, this.sheet.columnCount - 1).a1Column
            this.sheet.getCell(TOTAL_MU_ROW, BUDGET_COLUMN).formula = `=SUM(${first}${TOTAL_MU_ROW+1}:${last}${TOTAL_MU_ROW+1})`
            this.sheet.getCell(TOTAL_ROW, BUDGET_COLUMN).formula = `=SUM(${first}${TOTAL_ROW+1}:${last}${TOTAL_ROW+1})`
            await this.sheet.saveUpdatedCells()
        }
        await this.addLine({ ...data, reason: `${data.reason} ${marker}` })
    }

    public async addBuyMaterial(materialName: string, materialQuantity: number, ped: number, reason: string): Promise<void> {
        await this.addLine({
            date: Date.now(),
            reason,
            ped,
            materials: [{
                name: materialName,
                quantity: materialQuantity
            }]
        })
        for (let column = MATERIAL_COLUMN; column < this.sheet.columnCount; column++) {
            const titleName = this.sheet.getCell(TITLE_ROW, column).value
            if (materialName === titleName) {
                const unitValue = this.sheet.getCell(UNIT_VALUE_ROW, column).value
                this.sheet.getCell(MARKUP_ROW, column).value = -ped / (materialQuantity * unitValue)
                break
            }
        }
    }
}

export {
    BudgetSheet,
    BudgetSheetGetInfo,
    BudgetInfoData,
    BudgetLineData
}

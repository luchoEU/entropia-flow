import { AccountInventory } from '../../chrome-extension/src/content/accountInventory';
import { ItemsReader } from '../../chrome-extension/src/content/itemsReader';
import { BalanceReader } from '../../chrome-extension/src/content/balanceReader';
import InventoryManager from '../../chrome-extension/src/background/inventory/inventory';
import InventoryStorage from '../../chrome-extension/src/background/inventory/inventoryStorage';
import ViewSettings from '../../chrome-extension/src/background/settings/viewSettings';
import type { Inventory } from '../../chrome-extension/src/common/state';
import type IAlarmManager from '../../chrome-extension/src/chrome/IAlarmManager';
import { StandaloneAlarm } from './standaloneAlarm';
import { StandaloneRefresh, type RefreshStatus } from './standaloneRefresh';
import { StandaloneStorage } from './standaloneStorage';

interface BackendStorage {
    getData(key: string): Promise<string>;
    setData(key: string, value: string | null): Promise<void>;
    getKeys(): Promise<string[]>;
}

interface StandaloneBackendOptions {
    avatarName: string;
    storage: BackendStorage;
    request: typeof fetch;
    onStatus(status: RefreshStatus, message?: string, nextRefreshAt?: number): void;
    onInventory(inventory: Inventory[]): void;
    onInventorySummary?(lastUpdated?: number): void;
    alarm?: IAlarmManager;
    now?: () => number;
}

/** Per-avatar standalone services, independent of the account login mechanism. */
class StandaloneBackend {
    private readonly manager: InventoryManager;
    private readonly viewSettings: ViewSettings;
    private readonly refresh: StandaloneRefresh;

    constructor(private readonly options: StandaloneBackendOptions) {
        const avatar = options.avatarName.trim();
        if (!avatar || avatar.split(/\s+/).length < 2) {
            throw new Error('A full avatar name is required');
        }
        const area = new StandaloneStorage(options.storage, avatar);
        this.manager = new InventoryManager(new InventoryStorage(area), !!options.onInventorySummary);
        this.viewSettings = new ViewSettings(area);
        this.refresh = new StandaloneRefresh({
            alarm: options.alarm ?? new StandaloneAlarm(),
            request: async signal => {
                const request: typeof fetch = (input, init) => options.request(input, { ...init, signal });
                return new AccountInventory(new ItemsReader(request, false), new BalanceReader(request)).request(false);
            },
            save: async inventory => {
                inventory.avatarName = avatar;
                const boundary = await this.viewSettings.getLast();
                const list = options.onInventorySummary ? undefined : await this.manager.onNew(inventory, boundary);
                const inventoryDate = options.onInventorySummary ? await this.manager.onNewOwned(inventory, boundary) : inventory.meta.date;
                // Only a newly obtained, valid snapshot can start a fresh session.
                // Never replace an existing boundary, even if its snapshot is missing.
                if (!boundary) await this.viewSettings.setLast(inventoryDate);
                if (options.onInventorySummary) options.onInventorySummary(await this.manager.getLatestInventoryDate());
                else options.onInventory(list!);
            },
            onStatus: options.onStatus,
            now: options.now ?? (() => Date.now()),
            loadDeadline: async () => {
                const deadline = await area.get('refreshDeadline');
                return typeof deadline === 'number' ? deadline : undefined;
            },
            saveDeadline: deadline => area.set('refreshDeadline', deadline),
        });
    }

    async loadInventory(): Promise<Inventory[]> {
        return this.manager.getList();
    }

    async loadLatestInventoryDate(): Promise<number | undefined> {
        return this.manager.getLatestInventoryDate();
    }

    getInventoryManager(): InventoryManager {
        return this.manager;
    }

    getViewSettings(): ViewSettings {
        return this.viewSettings;
    }

    async start(intervalSeconds: number): Promise<void> {
        await this.refresh.start(intervalSeconds);
    }

    async stop(): Promise<void> {
        await this.refresh.stop();
    }

    async setInterval(intervalSeconds: number): Promise<void> {
        await this.refresh.setInterval(intervalSeconds);
    }

    async requestRefresh(): Promise<void> {
        await this.refresh.refresh(true);
    }
}

export { StandaloneBackend };

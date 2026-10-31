import { STRING_PLEASE_LOG_IN, URL_MY_BALANCE_DATA } from "../common/const";
import { Component, traceError } from "../common/trace";

/// BALANCE READER ///

interface Balance {
    errorText?: string,
    accountBalance?: number
}

class BalanceReader {
    constructor(private readonly request: typeof fetch = (input, init) => fetch(input, init)) {}

    public async requestBalanceHtml(): Promise<Balance> {
        const span = document.querySelector("span.stat-value") as HTMLSpanElement
        if (!span)
            return { errorText: "Text not found" } // TODO: this error is not shown

        const balance = parseFloat(span.innerText.replace(',',''))
        return { accountBalance: balance }
    }

    public async requestBalanceAjax(): Promise<Balance> {
        let json: Balance
        try {
            const options = {
                method: 'POST',
                headers: {
                    'Accept': 'application/json, text/javascript, */*; q=0.01',
                    'Origin': 'https://account.entropiauniverse.com',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                body: null
            };
            const res = await this.request(URL_MY_BALANCE_DATA, options)
            if (res.status === 401) {
                json = { errorText: STRING_PLEASE_LOG_IN }
            } else if (res.ok) {
                const data = await res.json()
                if (data.statusCode == 200) {
                    json = { accountBalance: data.accountBalance }
                }
                else {
                    json = { errorText: "Failed with status code: " + data.statusCode }
                }
            } else {
                json = { errorText: res.statusText }
            }
        } catch (e: any) {
            traceError(Component.BalanceReader, 'json exception:', e)
            json = { errorText: e.message }
        }
        return json
    }
}

export {
    Balance,
    BalanceReader
}

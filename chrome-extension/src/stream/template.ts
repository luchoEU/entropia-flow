import Mustache from "mustache";
import DOMPurify from "dompurify";
import { getUsedVariablesInTemplate, getUsedVariablesInTemplateList } from "./templateVariables";

// DOMPurify's default addresses, plus the files the Mac client serves to its own pages.
const ALLOWED_URI = /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|flow:\/\/localhost\/|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i

function _renderTemplate(template: string, variables: any): string {
    try {
        return Mustache.render(template, variables)
    } catch (e) {
        return `<p>${e}</p>`
    }
}

function renderHtmlTemplate(template: string, variables: any): string {
    const html = _renderTemplate(template, variables)
    const error = typeof variables?.__layoutError === 'string' ? variables.__layoutError : ''
    const notice = error && !template.includes('__layoutError') ? `<div role="alert">${Mustache.escape(error)}</div>` : ''
    return DOMPurify.sanitize(notice + html, { ALLOWED_URI_REGEXP: ALLOWED_URI })
}

function renderCssTemplate(template: string, variables: any): string {
    const css = _renderTemplate(template, variables)
    return DOMPurify.sanitize(css, {
        ALLOWED_ATTR: [], // No attributes in this case
        ALLOWED_TAGS: [], // No tags, just CSS rules
    });
}


export {
    renderHtmlTemplate,
    renderCssTemplate,
    getUsedVariablesInTemplate,
    getUsedVariablesInTemplateList,
}

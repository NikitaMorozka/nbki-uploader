package com.nbkiuploader.domain.model;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;

/**
 * Поля НБКИ, изменяемые через страницу настроек — аналог OVERRIDABLE_FIELDS в
 * nbkiSettingsService.js (сертификаты и адреса отправки/опроса).
 *
 * <p>Имена полей на JSON-проводе ({@code @JsonProperty}) обязаны точно совпадать с тем, что
 * ждёт фронтенд ({@code NbkiSettingsPage.jsx}) — он был написан ещё под Node-бэкенд, где вся
 * запись отдавалась как есть из {@code OVERRIDABLE_FIELDS}. Внутренние Java-имena (accessors:
 * {@link #baseUrl()}, {@link #curlCprocspCert()} и т.д.) короче и остаются как есть — их вызывает
 * только Java-код (CryptCpSigner, транспорты, use case'ы), к проводному формату отношения не имеют.
 */
public record NbkiOverridableSettings(
        String signCert,
        String encryptCert,
        String decryptThumbprint,
        @JsonProperty("nbkiCurlCprocspCert") String curlCprocspCert,
        @JsonProperty("nbkiBaseUrl") String baseUrl,
        @JsonProperty("nbkiUploadPath") String uploadPath,
        @JsonProperty("nbkiUploadPathnm") String uploadPathnm,
        @JsonProperty("nbkiTicketBaseUrls") List<String> ticketBaseUrls,
        @JsonProperty("nbkiOutPath") String outPath,
        String afBaseUrl,
        String afUploadPath,
        List<String> afTicketBaseUrls,
        boolean expressAlertsEnabled,
        String expressUrl,
        String expressToken,
        String expressGroupChatId,
        String expressMentionUserHuid,
        String expressMentionUserName,
        NotificationLevel nbkiUploadNotifyLevel,
        NotificationLevel nbkiTicket1NotifyLevel,
        NotificationLevel nbkiTicket2NotifyLevel,
        NotificationLevel afUploadNotifyLevel,
        NotificationLevel afTicket1NotifyLevel,
        NotificationLevel afTicket2NotifyLevel,
        AppLogLevel logLevel
) {
}

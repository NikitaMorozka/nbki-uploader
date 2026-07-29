package com.nbkiuploader.domain.model;

import java.util.List;

/** Частичное обновление настроек НБКИ — аналог patch-объекта в nbkiSettingsService.updateSettings(). */
public record NbkiSettingsPatch(
        String signCert,
        String encryptCert,
        String decryptThumbprint,
        String curlCprocspCert,
        String baseUrl,
        String uploadPath,
        String uploadPathnm,
        List<String> ticketBaseUrls,
        String outPath,
        String afBaseUrl,
        String afUploadPath,
        List<String> afTicketBaseUrls,
        Boolean expressAlertsEnabled,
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

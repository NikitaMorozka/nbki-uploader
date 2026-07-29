package com.nbkiuploader.infrastructure.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nbkiuploader.domain.model.AppLogLevel;
import com.nbkiuploader.domain.model.NbkiOverridableSettings;
import com.nbkiuploader.domain.model.NbkiSettingsPatch;
import com.nbkiuploader.domain.model.NotificationLevel;
import com.nbkiuploader.domain.port.CertificateStore;
import com.nbkiuploader.domain.port.ExpressNotifier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.logging.LogLevel;
import org.springframework.boot.logging.LoggingSystem;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/**
 * Живые (runtime-переопределяемые) значения сертификатов и адресов НБКИ — аналог трюка с
 * мутацией общего singleton config в nbkiSettingsService.js. В Java конфиг из application.yml
 * ({@link AppProperties}) неизменяем, поэтому все места, что раньше читали эти 9 полей из
 * AppProperties, теперь читают их отсюда — изменения на странице настроек становятся видны
 * сразу, без перезапуска, точно как в Node-версии.
 */
@Component
public class NbkiRuntimeSettings {

    private static final Logger log = LoggerFactory.getLogger(NbkiRuntimeSettings.class);

    /** Пакет приложения, для которого переключается уровень логирования из настроек — без Spring/Tomcat шума. */
    private static final String APP_LOGGER_PACKAGE = "com.nbkiuploader";

    private final Path settingsPath;
    private final AppProperties properties;
    private final CertificateStore certificateStore;
    private final ObjectMapper objectMapper;
    private volatile NbkiOverridableSettings current;

    public NbkiRuntimeSettings(AppProperties properties, CertificateStore certificateStore, ObjectMapper objectMapper) {
        this.properties = properties;
        this.certificateStore = certificateStore;
        this.objectMapper = objectMapper;
        this.settingsPath = Path.of(properties.dataDir()).resolve("nbki-settings.json");
        this.current = loadInitial();
        applyLogLevel(current.logLevel());
    }

    /** Значение, которое отдаётся вместо секретных полей Express на обычном GET настроек. */
    public static final String MASKED_VALUE = "••••••••";

    private NbkiOverridableSettings envDefaults() {
        return new NbkiOverridableSettings(
                properties.signCert(), properties.encryptCert(), properties.decryptThumbprint(),
                properties.curlCprocspCert(), properties.baseUrl(), properties.uploadPath(),
                properties.uploadPathnm(), properties.ticketBaseUrls(), properties.outPath(),
                properties.af().baseUrl(), properties.af().uploadPath(), properties.af().ticketBaseUrls(),
                properties.express().alertsEnabled(), properties.express().url(), properties.express().token(),
                properties.express().groupChatId(), properties.express().mentionUserHuid(), properties.express().mentionUserName(),
                NotificationLevel.ALL, NotificationLevel.ALL, NotificationLevel.ALL,
                NotificationLevel.ALL, NotificationLevel.ALL, NotificationLevel.ALL, AppLogLevel.INFO);
    }

    private NbkiOverridableSettings loadInitial() {
        NbkiOverridableSettings defaults = envDefaults();
        if (!Files.exists(settingsPath)) {
            return defaults;
        }
        try {
            NbkiOverridableSettings saved = objectMapper.readValue(settingsPath.toFile(), NbkiOverridableSettings.class);
            log.info("NBKI настройки: применены сохранённые значения: settingsPath={}", settingsPath);
            return applyNonBlank(defaults, saved);
        } catch (IOException e) {
            log.warn("NBKI настройки: не удалось прочитать файл настроек: {}", e.getMessage());
            return defaults;
        }
    }

    private NbkiOverridableSettings applyNonBlank(NbkiOverridableSettings base, NbkiOverridableSettings saved) {
        return new NbkiOverridableSettings(
                nonBlankOr(saved.signCert(), base.signCert()),
                nonBlankOr(saved.encryptCert(), base.encryptCert()),
                nonBlankOr(saved.decryptThumbprint(), base.decryptThumbprint()),
                nonBlankOr(saved.curlCprocspCert(), base.curlCprocspCert()),
                nonBlankOr(saved.baseUrl(), base.baseUrl()),
                nonBlankOr(saved.uploadPath(), base.uploadPath()),
                nonBlankOr(saved.uploadPathnm(), base.uploadPathnm()),
                saved.ticketBaseUrls() != null && !saved.ticketBaseUrls().isEmpty() ? saved.ticketBaseUrls() : base.ticketBaseUrls(),
                nonBlankOr(saved.outPath(), base.outPath()),
                nonBlankOr(saved.afBaseUrl(), base.afBaseUrl()),
                nonBlankOr(saved.afUploadPath(), base.afUploadPath()),
                saved.afTicketBaseUrls() != null && !saved.afTicketBaseUrls().isEmpty() ? saved.afTicketBaseUrls() : base.afTicketBaseUrls(),
                saved.expressAlertsEnabled(),
                nonBlankOr(saved.expressUrl(), base.expressUrl()),
                nonBlankOr(saved.expressToken(), base.expressToken()),
                nonBlankOr(saved.expressGroupChatId(), base.expressGroupChatId()),
                nonBlankOr(saved.expressMentionUserHuid(), base.expressMentionUserHuid()),
                nonBlankOr(saved.expressMentionUserName(), base.expressMentionUserName()),
                saved.nbkiUploadNotifyLevel() != null ? saved.nbkiUploadNotifyLevel() : base.nbkiUploadNotifyLevel(),
                saved.nbkiTicket1NotifyLevel() != null ? saved.nbkiTicket1NotifyLevel() : base.nbkiTicket1NotifyLevel(),
                saved.nbkiTicket2NotifyLevel() != null ? saved.nbkiTicket2NotifyLevel() : base.nbkiTicket2NotifyLevel(),
                saved.afUploadNotifyLevel() != null ? saved.afUploadNotifyLevel() : base.afUploadNotifyLevel(),
                saved.afTicket1NotifyLevel() != null ? saved.afTicket1NotifyLevel() : base.afTicket1NotifyLevel(),
                saved.afTicket2NotifyLevel() != null ? saved.afTicket2NotifyLevel() : base.afTicket2NotifyLevel(),
                saved.logLevel() != null ? saved.logLevel() : base.logLevel()
        );
    }

    private String nonBlankOr(String value, String fallback) {
        return value != null && !value.isBlank() ? value : fallback;
    }

    // Аксессоры для потребителей (CryptCpSigner, CurlCprocspNbkiTransport, use case'ы, контроллеры).
    public String signCert() {
        return current.signCert();
    }

    public String encryptCert() {
        return current.encryptCert();
    }

    public String decryptThumbprint() {
        return current.decryptThumbprint();
    }

    public String curlCprocspCert() {
        return current.curlCprocspCert();
    }

    public String baseUrl() {
        return current.baseUrl();
    }

    public String uploadPath() {
        return current.uploadPath();
    }

    public String uploadPathnm() {
        return current.uploadPathnm();
    }

    public List<String> ticketBaseUrls() {
        return current.ticketBaseUrls();
    }

    public String outPath() {
        return current.outPath();
    }

    public String afBaseUrl() {
        return current.afBaseUrl();
    }

    public String afUploadPath() {
        return current.afUploadPath();
    }

    public List<String> afTicketBaseUrls() {
        return current.afTicketBaseUrls();
    }

    public boolean expressAlertsEnabled() {
        return current.expressAlertsEnabled();
    }

    public String expressUrl() {
        return current.expressUrl();
    }

    public String expressToken() {
        return current.expressToken();
    }

    public String expressGroupChatId() {
        return current.expressGroupChatId();
    }

    public String expressMentionUserHuid() {
        return current.expressMentionUserHuid();
    }

    public String expressMentionUserName() {
        return current.expressMentionUserName();
    }

    public NotificationLevel notificationLevel(ExpressNotifier.Stage stage) {
        return switch (stage) {
            case NBKI_UPLOAD -> current.nbkiUploadNotifyLevel();
            case NBKI_TICKET1 -> current.nbkiTicket1NotifyLevel();
            case NBKI_TICKET2 -> current.nbkiTicket2NotifyLevel();
            case AF_UPLOAD -> current.afUploadNotifyLevel();
            case AF_TICKET1 -> current.afTicket1NotifyLevel();
            case AF_TICKET2 -> current.afTicket2NotifyLevel();
        };
    }

    public AppLogLevel logLevel() {
        return current.logLevel();
    }

    private void applyLogLevel(AppLogLevel level) {
        try {
            LoggingSystem loggingSystem = LoggingSystem.get(getClass().getClassLoader());
            loggingSystem.setLogLevel(APP_LOGGER_PACKAGE, LogLevel.valueOf(level.name()));
            log.info("Уровень логирования {} установлен: {}", APP_LOGGER_PACKAGE, level);
        } catch (Exception e) {
            log.warn("Не удалось применить уровень логирования {}: {}", level, e.getMessage());
        }
    }

    /** Полные значения без маскировки — только для password-gated reveal-эндпоинта. */
    public NbkiOverridableSettings getSettings() {
        return current;
    }

    /**
     * То же самое, что {@link #getSettings()}, но с секретными полями Express, заменёнными на
     * {@link #MASKED_VALUE} — то, что видно на странице настроек без раскрытия паролем.
     */
    public NbkiOverridableSettings getMaskedSettings() {
        NbkiOverridableSettings s = current;
        return new NbkiOverridableSettings(
                s.signCert(), s.encryptCert(), s.decryptThumbprint(), s.curlCprocspCert(),
                s.baseUrl(), s.uploadPath(), s.uploadPathnm(), s.ticketBaseUrls(), s.outPath(),
                s.afBaseUrl(), s.afUploadPath(), s.afTicketBaseUrls(),
                s.expressAlertsEnabled(),
                maskIfSet(s.expressUrl()), maskIfSet(s.expressToken()), maskIfSet(s.expressGroupChatId()),
                maskIfSet(s.expressMentionUserHuid()), maskIfSet(s.expressMentionUserName()),
                s.nbkiUploadNotifyLevel(), s.nbkiTicket1NotifyLevel(), s.nbkiTicket2NotifyLevel(),
                s.afUploadNotifyLevel(), s.afTicket1NotifyLevel(), s.afTicket2NotifyLevel(), s.logLevel()
        );
    }

    private String maskIfSet(String value) {
        return value != null && !value.isBlank() ? MASKED_VALUE : "";
    }

    public List<CertificateStore.CertificateInfo> getCertificates() {
        return certificateStore.listCertificates();
    }

    /** Пароль на изменение настроек — задаётся NBKI_SETTINGS_PASSWORD в конфиге. */
    public boolean verifyPassword(String password) {
        return password != null && !password.isEmpty() && password.equals(properties.settingsPassword());
    }

    public synchronized NbkiOverridableSettings updateSettings(NbkiSettingsPatch patch) {
        current = new NbkiOverridableSettings(
                patch.signCert() != null ? normalizeThumbprint(patch.signCert(), current.signCert()) : current.signCert(),
                patch.encryptCert() != null ? normalizeThumbprint(patch.encryptCert(), current.encryptCert()) : current.encryptCert(),
                patch.decryptThumbprint() != null ? normalizeThumbprint(patch.decryptThumbprint(), current.decryptThumbprint()) : current.decryptThumbprint(),
                patch.curlCprocspCert() != null ? normalizeThumbprint(patch.curlCprocspCert(), current.curlCprocspCert()) : current.curlCprocspCert(),
                trimmedOrCurrent(patch.baseUrl(), current.baseUrl(), true),
                trimmedOrCurrent(patch.uploadPath(), current.uploadPath(), false),
                trimmedOrCurrent(patch.uploadPathnm(), current.uploadPathnm(), false),
                nonEmptyListOrCurrent(patch.ticketBaseUrls(), current.ticketBaseUrls()),
                trimmedOrCurrent(patch.outPath(), current.outPath(), false),
                trimmedOrCurrent(patch.afBaseUrl(), current.afBaseUrl(), true),
                trimmedOrCurrent(patch.afUploadPath(), current.afUploadPath(), false),
                nonEmptyListOrCurrent(patch.afTicketBaseUrls(), current.afTicketBaseUrls()),
                patch.expressAlertsEnabled() != null ? patch.expressAlertsEnabled() : current.expressAlertsEnabled(),
                secretOrCurrent(patch.expressUrl(), current.expressUrl()),
                secretOrCurrent(patch.expressToken(), current.expressToken()),
                secretOrCurrent(patch.expressGroupChatId(), current.expressGroupChatId()),
                secretOrCurrent(patch.expressMentionUserHuid(), current.expressMentionUserHuid()),
                secretOrCurrent(patch.expressMentionUserName(), current.expressMentionUserName()),
                patch.nbkiUploadNotifyLevel() != null ? patch.nbkiUploadNotifyLevel() : current.nbkiUploadNotifyLevel(),
                patch.nbkiTicket1NotifyLevel() != null ? patch.nbkiTicket1NotifyLevel() : current.nbkiTicket1NotifyLevel(),
                patch.nbkiTicket2NotifyLevel() != null ? patch.nbkiTicket2NotifyLevel() : current.nbkiTicket2NotifyLevel(),
                patch.afUploadNotifyLevel() != null ? patch.afUploadNotifyLevel() : current.afUploadNotifyLevel(),
                patch.afTicket1NotifyLevel() != null ? patch.afTicket1NotifyLevel() : current.afTicket1NotifyLevel(),
                patch.afTicket2NotifyLevel() != null ? patch.afTicket2NotifyLevel() : current.afTicket2NotifyLevel(),
                patch.logLevel() != null ? patch.logLevel() : current.logLevel()
        );
        persist();
        applyLogLevel(current.logLevel());
        log.info("NBKI настройки: обновлены");
        return current;
    }

    public synchronized NbkiOverridableSettings resetToDefaults() {
        current = envDefaults();
        try {
            Files.deleteIfExists(settingsPath);
        } catch (IOException ignored) {
            // не критично
        }
        applyLogLevel(current.logLevel());
        log.info("NBKI настройки: сброшены к значениям по умолчанию");
        return current;
    }

    private List<String> nonEmptyListOrCurrent(List<String> patchValue, List<String> currentValue) {
        if (patchValue == null) return currentValue;
        List<String> cleaned = patchValue.stream().map(String::trim).filter(s -> !s.isEmpty()).toList();
        return cleaned.isEmpty() ? currentValue : cleaned;
    }

    private String trimmedOrCurrent(String value, String currentValue, boolean stripTrailingSlash) {
        if (value == null) return currentValue;
        String trimmed = value.trim();
        if (trimmed.isEmpty()) return currentValue;
        return stripTrailingSlash ? trimTrailingSlash(trimmed) : trimmed;
    }

    private String trimTrailingSlash(String value) {
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }

    /**
     * Для секретных полей Express: null — поле не пришло в patch, не трогаем; ровно
     * {@link #MASKED_VALUE} — фронтенд просто вернул маску не раскрыв значение (не был введён
     * пароль на reveal), тоже не трогаем; иначе — новое значение, в т.ч. пустая строка, чтобы
     * можно было явно очистить поле.
     */
    private String secretOrCurrent(String value, String currentValue) {
        if (value == null || MASKED_VALUE.equals(value)) {
            return currentValue;
        }
        return value.trim();
    }

    private String normalizeThumbprint(String value, String fallback) {
        String hexOnly = value.replaceAll("\\s+", "").replaceAll("[^0-9A-Fa-f]", "");
        if (hexOnly.isEmpty()) {
            return fallback;
        }
        return certificateStore.resolveThumbprint(hexOnly);
    }

    private void persist() {
        try {
            Files.createDirectories(settingsPath.getParent());
            objectMapper.writerWithDefaultPrettyPrinter().writeValue(settingsPath.toFile(), current);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}

package com.nbkiuploader.domain.port;

import java.util.List;

/** Хранилище сертификатов ОС (certmgr) — аналог getCertmgrCertificates()/resolveCertificateThumbprint() в config.js. */
public interface CertificateStore {

    record CertificateInfo(String serial, String sha1) {
    }

    List<CertificateInfo> listCertificates();

    /** Принимает thumbprint или серийный номер, возвращает нормализованный thumbprint (sha1, lowercase). */
    String resolveThumbprint(String serialOrThumbprint);
}

package com.nbkiuploader.domain.port.af;

import com.nbkiuploader.domain.model.af.AfWatchStatus;

/** Персистентный след последней/ошибочных обработок наблюдателя share-папки — аналог watch-state.json. */
public interface AfWatchStateStore {

    AfWatchStatus.AfLastProcessed getLastProcessed();

    void recordProcessed(AfWatchStatus.AfLastProcessed lastProcessed);

    java.util.List<AfWatchStatus.AfWatchError> getErrors();

    void recordError(String filename, String message);
}

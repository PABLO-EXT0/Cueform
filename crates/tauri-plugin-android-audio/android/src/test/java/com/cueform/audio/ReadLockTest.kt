package com.cueform.audio

import java.util.concurrent.CountDownLatch
import java.util.concurrent.locks.ReentrantReadWriteLock
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReadLockTest {
    @Test
    fun proceedsWithoutLockWhenWriterHoldsIt() {
        val lock = ReentrantReadWriteLock()
        val held = CountDownLatch(1)
        val release = CountDownLatch(1)
        val writer = Thread { lock.writeLock().lock(); held.countDown(); release.await(); lock.writeLock().unlock() }
        writer.start(); held.await()
        val t0 = System.nanoTime()
        val got = lock.readOrProceed(200) { it }
        val ms = (System.nanoTime() - t0) / 1_000_000
        assertFalse(got)
        assertTrue("took $ms ms", ms in 150..1000)
        release.countDown(); writer.join()
    }

    @Test
    fun releasesLockAfterNormalRun() {
        val lock = ReentrantReadWriteLock()
        assertTrue(lock.readOrProceed(200) { it })
        assertTrue(lock.writeLock().tryLock())
    }
}

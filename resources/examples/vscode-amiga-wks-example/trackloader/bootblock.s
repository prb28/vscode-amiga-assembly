;==============================================================================
; Boot block: loads the program (gencop.s and its examples) from the tracks of the
; floppy, without AmigaDOS
;
; The Amiga reads the first 2 sectors (1024 bytes) of the floppy in memory, at any
; address, and calls the code after the header with:
;   a1 = request of trackdisk.device, already open
;   a6 = execbase
; The task "trackloader: create ADF" builds this file, adds its checksum and writes
; the program just after it on the floppy. To debug the program, choose the launch
; configuration "WinUAE Trackloader Debug" or "FS-UAE Trackloader Debug".
;==============================================================================
LOAD_ADDRESS  = $40000                                   ; the same in raw.ld and launch.json (segments)
LOAD_OFFSET   = 1024                                     ; the same in tasks.json (rawFiles)
LOAD_SIZE     = 160*512                                  ; whole sectors: increase it with the size of the program

CMD_READ      = 2
TD_MOTOR      = 9
IO_COMMAND    = 28
IO_ERROR      = 31
IO_LENGTH     = 36
IO_DATA       = 40
IO_OFFSET     = 44
_LVOAllocAbs  = -204
_LVODoIO      = -456

              dc.b        "DOS",0
              dc.l        0                              ; checksum, set by the task
              dc.l        880
;==============================================================================
              move.l      a1,a5
              move.l      #LOAD_SIZE,d0                  ; the system must not use this memory
              lea         LOAD_ADDRESS,a1
              jsr         _LVOAllocAbs(a6)
              tst.l       d0
              beq.s       load_error
load_program:
              move.l      a5,a1
              move.w      #CMD_READ,IO_COMMAND(a1)
              move.l      #LOAD_SIZE,IO_LENGTH(a1)       ; with the BSS sections, written as zeros
              move.l      #LOAD_ADDRESS,IO_DATA(a1)
              move.l      #LOAD_OFFSET,IO_OFFSET(a1)
              jsr         _LVODoIO(a6)
              tst.b       IO_ERROR(a5)
              bne.s       load_error
              move.l      a5,a1
              move.w      #TD_MOTOR,IO_COMMAND(a1)
              clr.l       IO_LENGTH(a1)                  ; 0: motor off
              jsr         _LVODoIO(a6)
              jsr         LOAD_ADDRESS                   ; it keeps a5 and a6
              bra.s       load_program                           ; there is no AmigaDOS to go back to: start again

load_error:
              move.w      #$f00,$dff180                  ; red screen
              bra.s       load_error
